import {
  createHash,
  createPublicKey,
  randomBytes,
  randomInt,
  timingSafeEqual,
  verify as cryptoVerify,
  type JsonWebKey,
} from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { z } from "zod";
import {
  CustomerPasswordLoginSchema,
  CustomerPinSchema,
  CustomerPinSetupConfirmSchema,
  CustomerRegisterCompleteSchema,
  CustomerRegisterRequestOtpSchema,
  CustomerRegisterSchema,
  CustomerRegisterVerifyOtpSchema,
  OtpChannelSchema,
  OtpCodeSchema,
} from "@aus/shared/contracts";
import {
  AppError,
  computeBlindIndex,
  decryptPii,
  encryptPii,
  generateNonSequentialId,
  hashSecret,
  isGoogleOAuthConfigured,
  maskEmail,
  maskPhone,
  normalizeIndonesianPhone,
  parseOrThrow,
  sha256Hex,
  summarizeIp,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm, CustomerUserRow } from "../auth-realm.js";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_PER_HOUR = 5;
const REG_TOKEN_TTL_SECONDS = 10 * 60;
const MFA_TTL_SECONDS = 5 * 60;
const MFA_MAX_ATTEMPTS = 5;
const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 15 * 60 * 1000;
const DORMANT_MS = 30 * 24 * 60 * 60 * 1000;

const OtpVerifyBodySchema = z.object({
  challengeId: z.string().min(8).max(64),
  code: OtpCodeSchema,
});

const OtpResendBodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  channel: OtpChannelSchema.default("email"),
  purpose: z.enum(["signup", "pin_reset", "dormant_verify", "step_up", "contact_change"]).default("signup"),
});

const PinSetupBodySchema = z.object({
  pin: CustomerPinSchema,
});

const PinVerifyStep2Schema = z.object({
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
});

const PinResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  channel: OtpChannelSchema.default("email"),
});

const PinResetConfirmSchema = z.object({
  challengeId: z.string().min(8).max(64),
  code: OtpCodeSchema,
  newPin: CustomerPinSchema,
});

interface OtpChallengeRow {
  id: string;
  user_id: string | null;
  destination_hmac: string;
  channel: "email";
  purpose: "signup" | "pin_reset" | "dormant_verify" | "step_up" | "contact_change";
  code_hash: string;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
}

interface PinCredentialRow {
  user_id: string;
  pin_hash: string;
  failed_attempts: number;
  locked_until: Date | null;
}

interface MfaChallengeRecord {
  userId: string;
  emailMasked: string;
  mode: "pin_verify" | "pin_setup";
  attempts: number;
  createdAt: string;
}

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface GoogleJwtPayload {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  nonce?: string;
}

let cachedGoogleJwks: { keys: GoogleJwk[]; fetchedAt: number } | null = null;

function generateSixDigitOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function safeTimingEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** Allow only single-slash relative storefront paths to block open redirects. */
function sanitizeNextPath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  if (trimmed.includes("\\") || trimmed.includes("\r") || trimmed.includes("\n")) return "/";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("/javascript:") || lower.startsWith("/data:")) return "/";
  return trimmed.length > 256 ? "/" : trimmed;
}

function readCookieValue(req: FastifyRequest, cookieName: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name !== cookieName) continue;
    const rawVal = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return null;
    }
  }
  return null;
}

function formatSafeUser(user: CustomerUserRow, piiKeyHex: string) {
  return {
    id: user.id,
    fullName: user.full_name,
    email: decryptPii(user.email_enc, piiKeyHex),
    emailMasked: user.email_masked,
    phone: user.phone_enc ? decryptPii(user.phone_enc, piiKeyHex) : null,
    phoneMasked: user.phone_masked ?? "",
    emailVerified: user.email_verified,
    phoneVerified: user.phone_verified,
    pinSetupRequired: user.pin_setup_required,
    termsVersion: user.terms_version,
    themePreference: user.theme_preference,
    lastActiveAt: user.last_active_at.toISOString(),
  };
}

function formatScopedCookie(
  name: string,
  value: string,
  maxAge: number,
  path: string,
  secure: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function appendSetCookie(reply: FastifyReply, cookieHeader: string): void {
  const existing = reply.getHeader("set-cookie");
  if (!existing) {
    reply.header("Set-Cookie", cookieHeader);
    return;
  }
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
  reply.header("Set-Cookie", [...list, cookieHeader]);
}

async function fetchGoogleJwks(): Promise<GoogleJwk[]> {
  if (cachedGoogleJwks && Date.now() - cachedGoogleJwks.fetchedAt < 60 * 60 * 1000) {
    return cachedGoogleJwks.keys;
  }
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Unable to fetch Google signing keys");
  }
  const data = (await res.json()) as { keys?: GoogleJwk[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Invalid Google JWKS response");
  }
  cachedGoogleJwks = { keys: data.keys, fetchedAt: Date.now() };
  return data.keys;
}

async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string,
  expectedNonce: string
): Promise<{ sub: string; email: string; name: string }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Malformed Google ID token");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64!, "base64url").toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== "RS256" || !header.kid) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Unsupported Google ID token algorithm");
  }
  const jwks = await fetchGoogleJwks();
  const matched = jwks.find((k) => k.kid === header.kid);
  if (!matched) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Google signing key not found");
  }
  const publicKey = createPublicKey({ key: matched, format: "jwk" });
  const sigValid = cryptoVerify(
    "RSA-SHA256",
    Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
    publicKey,
    Buffer.from(sigB64!, "base64url")
  );
  if (!sigValid) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Invalid Google ID token signature");
  }
  const payload = JSON.parse(Buffer.from(payloadB64!, "base64url").toString("utf8")) as GoogleJwtPayload;
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Invalid Google ID token issuer");
  }
  const audMatches = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedClientId)
    : payload.aud === expectedClientId;
  if (!audMatches) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Invalid Google ID token audience");
  }
  if (!payload.exp || payload.exp + 60 < Math.floor(Date.now() / 1000)) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Google ID token has expired");
  }
  if (!payload.nonce || !safeTimingEqualStr(payload.nonce, expectedNonce)) {
    throw new AppError(401, "OAUTH_INVALID_TOKEN", "Google ID token nonce mismatch");
  }
  if (!payload.sub || !payload.email || payload.email_verified !== true) {
    throw new AppError(403, "OAUTH_EMAIL_UNVERIFIED", "A verified Google email address is required");
  }
  const normalizedEmail = payload.email.trim().toLowerCase();
  const displayName = (payload.name ?? normalizedEmail.split("@")[0] ?? "Customer").trim().slice(0, 80);
  return { sub: payload.sub, email: normalizedEmail, name: displayName.length >= 2 ? displayName : "Customer" };
}

export interface CustomerAuthRouteDeps {
  env: AppEnv;
  pool: Pool;
  redis: Redis;
  realm: CustomerAuthRealm;
  notifications: INotificationDeliveryAdapter;
  rateLimiter: IRateLimitStoreAdapter;
}

async function enforceOtpSendLimits(
  rateLimiter: IRateLimitStoreAdapter,
  reply: FastifyReply,
  destinationHmac: string,
  ip: string
) {
  const cooldown = await rateLimiter.consume(
    `rl:otp:cd:${destinationHmac}`,
    1,
    OTP_RESEND_COOLDOWN_SECONDS
  );
  if (!cooldown.allowed) {
    reply.header("Retry-After", String(cooldown.retryAfterSeconds));
    throw new AppError(
      429,
      "OTP_COOLDOWN",
      `Please wait ${cooldown.retryAfterSeconds}s before requesting another code`
    );
  }

  const hourlyDest = await rateLimiter.consume(`rl:otp:hr:${destinationHmac}`, OTP_MAX_PER_HOUR, 3600);
  if (!hourlyDest.allowed) {
    reply.header("Retry-After", String(hourlyDest.retryAfterSeconds));
    throw new AppError(429, "OTP_RATE_LIMIT", "Hourly verification code limit reached for this email");
  }

  const hourlyIp = await rateLimiter.consume(`rl:otp:ip:${ip}`, OTP_MAX_PER_HOUR * 4, 3600);
  if (!hourlyIp.allowed) {
    reply.header("Retry-After", String(hourlyIp.retryAfterSeconds));
    throw new AppError(429, "OTP_RATE_LIMIT", "Hourly verification code limit reached for this IP");
  }
}

async function createAndDeliverEmailOtp(
  deps: CustomerAuthRouteDeps,
  params: {
    userId: string | null;
    purpose: OtpChallengeRow["purpose"];
    recipient: string;
    recipientMasked: string;
    destinationHmac: string;
  }
): Promise<{ challengeId: string; expiresAt: Date }> {
  const challengeId = `otp_${generateNonSequentialId(16)}`;
  const code = generateSixDigitOtp();
  const codeHash = await hashSecret(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await deps.pool.query(
    `INSERT INTO auth_customer.otp_challenges (
       id, user_id, destination_hmac, channel, purpose, code_hash, expires_at
     ) VALUES ($1,$2,$3,'email',$4,$5,$6)`,
    [
      challengeId,
      params.userId,
      params.destinationHmac,
      params.purpose,
      codeHash,
      expiresAt.toISOString(),
    ]
  );

  await deps.notifications.sendOtp({
    channel: "email",
    recipient: params.recipient,
    recipientMasked: params.recipientMasked,
    purpose: params.purpose,
    code,
    expiresAt,
  });

  return { challengeId, expiresAt };
}

async function verifyOtpChallenge(
  pool: Pool,
  challengeId: string,
  code: string,
  expectedPurposes: OtpChallengeRow["purpose"][]
): Promise<OtpChallengeRow> {
  const res = await pool.query<OtpChallengeRow>(
    "SELECT * FROM auth_customer.otp_challenges WHERE id = $1 LIMIT 1",
    [challengeId]
  );
  const row = res.rows[0];
  if (!row || !expectedPurposes.includes(row.purpose)) {
    throw new AppError(422, "OTP_INVALID_CHALLENGE", "Verification challenge not found");
  }
  if (row.consumed_at) {
    throw new AppError(422, "OTP_ALREADY_USED", "Verification code has already been used");
  }
  if (row.expires_at.getTime() <= Date.now()) {
    throw new AppError(422, "OTP_EXPIRED", "Verification code has expired");
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum verification attempts exceeded");
  }

  const matched = await verifySecret(code, row.code_hash);
  if (!matched) {
    const upd = await pool.query<{ attempts: number }>(
      `UPDATE auth_customer.otp_challenges
       SET attempts = attempts + 1
       WHERE id = $1 AND attempts < $2
       RETURNING attempts`,
      [row.id, OTP_MAX_ATTEMPTS]
    );
    if ((upd.rowCount ?? 0) === 0) {
      throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum verification attempts exceeded");
    }
    throw new AppError(401, "OTP_MISMATCH", "Invalid verification code");
  }

  const consumed = await pool.query<OtpChallengeRow>(
    `UPDATE auth_customer.otp_challenges
     SET consumed_at = NOW()
     WHERE id = $1 AND consumed_at IS NULL
     RETURNING *`,
    [row.id]
  );
  if (!consumed.rows[0]) {
    throw new AppError(422, "OTP_ALREADY_USED", "Verification code has already been used");
  }
  return consumed.rows[0];
}

async function forwardToBetterAuth(
  req: FastifyRequest,
  reply: FastifyReply,
  realm: CustomerAuthRealm
) {
  const url = `${realm.allowedOrigins[0]}${req.raw.url ?? req.url}`;
  const headers = realm.headersFromFastify(req);
  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined;
  const webReq = new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? JSON.stringify(req.body) : undefined,
  });

  const webRes = await realm.auth.handler(webReq);
  reply.status(webRes.status);
  webRes.headers.forEach((val, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    reply.header(key, val);
  });
  const setCookies =
    typeof (webRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === "function"
      ? (webRes.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];
  if (setCookies.length > 0) {
    reply.header("Set-Cookie", setCookies);
  }
  const text = await webRes.text();
  return reply.send(text.length > 0 ? text : undefined);
}

export async function registerCustomerAuthRoutes(
  app: FastifyInstance,
  deps: CustomerAuthRouteDeps
): Promise<void> {
  const isProd = deps.env.NODE_ENV === "production";
  const mfaCookieName = isProd ? "__Secure-aus_cust_mfa" : "aus_cust_mfa";
  const oauthStateCookieName = isProd ? "__Secure-aus_oauth_state" : "aus_oauth_state";
  const mfaRedisKey = (rawToken: string) => `mfa:cust:${sha256Hex(rawToken)}`;
  const regOtpRedisKey = (challengeId: string) => `reg:otp:${challengeId}`;
  const regTokenRedisKey = (rawToken: string) => `reg:token:${sha256Hex(rawToken)}`;
  const oauthStateRedisKey = (state: string) => `oauth:google:state:${sha256Hex(state)}`;

  // Constant-time anti-enumeration dummy hashes computed once per instance.
  const dummyPasswordHash = await hashSecret("Dummy!AntiEnum2026"); // gitleaks:allow
  const dummyPinHash = await hashSecret("849201");

  async function issueMfaChallengeCookie(
    reply: FastifyReply,
    user: CustomerUserRow,
    mode: "pin_verify" | "pin_setup"
  ): Promise<void> {
    const rawMfaToken = generateNonSequentialId(32);
    const payload: MfaChallengeRecord = {
      userId: user.id,
      emailMasked: user.email_masked,
      mode,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    await deps.redis.set(mfaRedisKey(rawMfaToken), JSON.stringify(payload), "EX", MFA_TTL_SECONDS);
    appendSetCookie(
      reply,
      formatScopedCookie(mfaCookieName, rawMfaToken, MFA_TTL_SECONDS, "/api/store/auth", isProd)
    );
  }

  function clearMfaCookie(reply: FastifyReply): void {
    appendSetCookie(reply, formatScopedCookie(mfaCookieName, "", 0, "/api/store/auth", isProd));
  }

  async function peekMfaChallenge(req: FastifyRequest): Promise<{
    rawToken: string;
    key: string;
    record: MfaChallengeRecord;
    ttl: number;
  }> {
    const rawToken = readCookieValue(req, mfaCookieName);
    if (!rawToken || rawToken.length < 16) {
      throw new AppError(401, "MFA_REQUIRED", "Complete email & password sign-in first");
    }
    const key = mfaRedisKey(rawToken);
    const [rawJson, ttl] = await Promise.all([deps.redis.get(key), deps.redis.ttl(key)]);
    if (!rawJson || ttl <= 0) {
      throw new AppError(401, "MFA_EXPIRED", "Verification step expired. Please sign in again.");
    }
    return {
      rawToken,
      key,
      record: JSON.parse(rawJson) as MfaChallengeRecord,
      ttl,
    };
  }

  // Better Auth passthrough (no default /sign-up/email bypassing email OTP).
  app.get("/api/store/auth/ok", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  app.get("/api/store/auth/get-session", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  app.post("/api/store/auth/sign-out", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  // v1.2.0 (#34, #33): Disable customer passkey endpoints (table retained per expand-and-contract)
  app.all("/api/store/auth/passkey/*", async (_req, reply) => {
    return reply.status(410).send({
      error: "PASSKEY_DISABLED",
      message: "Use Email, Password, and 6-digit PIN sign-in.",
    });
  });

  // =========================================================
  // v1.2.0 Wave 3 (#30, #31): 3-Step Email-Only Registration
  // =========================================================

  // Step 1: Request 6-digit email verification code (anti-enumeration safe)
  app.post("/api/store/auth/register/request-otp", async (req, reply) => {
    const body = parseOrThrow(CustomerRegisterRequestOtpSchema, req.body, "Invalid email address", true);
    const ip = summarizeIp(req.ip);
    const emailNormalized = body.email.trim().toLowerCase();
    const emailHmac = computeBlindIndex(emailNormalized, deps.env.PII_HMAC_KEY_HEX);
    const emailMasked = maskEmail(emailNormalized);

    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const existing = await deps.pool.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_hmac = $1 LIMIT 1",
      [emailHmac]
    );
    if (existing.rows[0]) {
      // Anti-enumeration: return identical success shape without exposing account existence or sending a real OTP.
      return reply.status(200).send({
        sent: true,
        challengeId: `otp_${generateNonSequentialId(16)}`,
        emailMasked,
        expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
        cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    }

    const { challengeId, expiresAt } = await createAndDeliverEmailOtp(deps, {
      userId: null,
      purpose: "signup",
      recipient: emailNormalized,
      recipientMasked: emailMasked,
      destinationHmac: emailHmac,
    });
    await deps.redis.set(
      regOtpRedisKey(challengeId),
      JSON.stringify({
        emailEnc: encryptPii(emailNormalized, deps.env.PII_ENCRYPTION_KEY_HEX),
        emailHmac,
        emailMasked,
      }),
      "EX",
      Math.ceil(OTP_TTL_MS / 1000)
    );

    return reply.status(200).send({
      sent: true,
      challengeId,
      emailMasked,
      expiresAt: expiresAt.toISOString(),
      cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    });
  });

  // Step 2: Verify 6-digit email OTP -> issues single-use short-lived registration token (NO session cookie)
  app.post("/api/store/auth/register/verify-otp", async (req, reply) => {
    const body = parseOrThrow(CustomerRegisterVerifyOtpSchema, req.body, "Invalid verification code", true);
    const challenge = await verifyOtpChallenge(deps.pool, body.challengeId, body.code, ["signup"]);
    if (challenge.user_id !== null) {
      throw new AppError(422, "OTP_INVALID_CHALLENGE", "Verification challenge is not a signup challenge");
    }

    const pendingJson = await deps.redis.getdel(regOtpRedisKey(challenge.id));
    if (!pendingJson) {
      throw new AppError(422, "OTP_EXPIRED", "Verification session expired. Please request a new code.");
    }
    const pending = JSON.parse(pendingJson) as {
      emailEnc: string;
      emailHmac: string;
      emailMasked: string;
    };

    const registrationToken = generateNonSequentialId(32);
    await deps.redis.set(
      regTokenRedisKey(registrationToken),
      JSON.stringify(pending),
      "EX",
      REG_TOKEN_TTL_SECONDS
    );

    return reply.status(200).send({
      verified: true,
      registrationToken,
      emailMasked: pending.emailMasked,
      expiresInSeconds: REG_TOKEN_TTL_SECONDS,
    });
  });

  // Step 3: Complete account creation (Full Name + Password + Confirm + Terms/Privacy -> pin_setup_required = true)
  app.post("/api/store/auth/register/complete", async (req, reply) => {
    const body = parseOrThrow(CustomerRegisterCompleteSchema, req.body, "Invalid registration details", true);
    const pendingJson = await deps.redis.getdel(regTokenRedisKey(body.registrationToken));
    if (!pendingJson) {
      throw new AppError(401, "INVALID_REGISTRATION_TOKEN", "Email verification expired or was already used.");
    }
    const pending = JSON.parse(pendingJson) as {
      emailEnc: string;
      emailHmac: string;
      emailMasked: string;
    };

    const existing = await deps.pool.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_hmac = $1 LIMIT 1",
      [pending.emailHmac]
    );
    if (existing.rows[0]) {
      throw new AppError(409, "ACCOUNT_EXISTS", "An account with this email already exists");
    }

    const userId = `cst_${generateNonSequentialId(16)}`;
    const passwordHash = await hashSecret(body.password);
    const termsAcceptedAt = new Date();

    await deps.pool.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
         email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,NULL,NULL,NULL,$6,TRUE,TRUE,FALSE,'v1.2',$7,'active',NOW())`,
      [
        userId,
        body.fullName,
        pending.emailEnc,
        pending.emailHmac,
        pending.emailMasked,
        passwordHash,
        termsAcceptedAt.toISOString(),
      ]
    );

    return reply.status(201).send({
      registered: true,
      userId,
      emailMasked: pending.emailMasked,
      pinSetupRequired: true,
      termsVersion: "v1.2",
      termsAcceptedAt: termsAcceptedAt.toISOString(),
    });
  });

  // Email-only single-request registration endpoint (retains compatibility for backend API tests; rejects SMS/WhatsApp)
  app.post("/api/store/auth/register", async (req, reply) => {
    const body = parseOrThrow(CustomerRegisterSchema, req.body, "Invalid request payload", true);
    const ip = summarizeIp(req.ip);
    const emailNormalized = body.email.trim().toLowerCase();
    const phoneNormalized = body.phone ? normalizeIndonesianPhone(body.phone) : null;
    const emailHmac = computeBlindIndex(emailNormalized, deps.env.PII_HMAC_KEY_HEX);
    const phoneHmac = phoneNormalized
      ? computeBlindIndex(phoneNormalized, deps.env.PII_HMAC_KEY_HEX)
      : null;

    const existing = phoneHmac
      ? await deps.pool.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE email_hmac = $1 OR phone_hmac = $2 LIMIT 1",
          [emailHmac, phoneHmac]
        )
      : await deps.pool.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE email_hmac = $1 LIMIT 1",
          [emailHmac]
        );
    if (existing.rows[0]) {
      throw new AppError(409, "ACCOUNT_EXISTS", "An account with those details already exists");
    }

    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const userId = `cst_${generateNonSequentialId(16)}`;
    const emailMasked = maskEmail(emailNormalized);
    const phoneMasked = phoneNormalized ? maskPhone(phoneNormalized) : null;
    const passwordHash = body.password ? await hashSecret(body.password) : null;
    const termsAcceptedAt = new Date();

    await deps.pool.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
         email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE,FALSE,'v1.2',$11,'active',NOW())`,
      [
        userId,
        body.fullName,
        encryptPii(emailNormalized, deps.env.PII_ENCRYPTION_KEY_HEX),
        emailHmac,
        emailMasked,
        phoneNormalized ? encryptPii(phoneNormalized, deps.env.PII_ENCRYPTION_KEY_HEX) : null,
        phoneHmac,
        phoneMasked,
        passwordHash,
        Boolean(passwordHash),
        termsAcceptedAt.toISOString(),
      ]
    );

    const { challengeId, expiresAt } = await createAndDeliverEmailOtp(deps, {
      userId,
      purpose: "signup",
      recipient: emailNormalized,
      recipientMasked: emailMasked,
      destinationHmac: emailHmac,
    });

    return reply.status(201).send({
      userId,
      challengeId,
      channel: "email",
      emailMasked,
      phoneMasked: phoneMasked ?? "",
      termsVersion: "v1.2",
      termsAcceptedAt: termsAcceptedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
  });

  // Email OTP Verification -> marks email verified & issues HttpOnly SameSite=Lax session
  app.post("/api/store/auth/otp/verify", async (req, reply) => {
    const body = parseOrThrow(OtpVerifyBodySchema, req.body, "Invalid request payload", true);
    const challenge = await verifyOtpChallenge(deps.pool, body.challengeId, body.code, [
      "signup",
      "step_up",
    ]);
    if (!challenge.user_id) {
      throw new AppError(422, "OTP_INVALID_USER", "Challenge has no associated user");
    }

    if (challenge.purpose === "signup") {
      await deps.pool.query(
        "UPDATE auth_customer.users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1",
        [challenge.user_id]
      );
    }

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
      [challenge.user_id]
    );
    const user = userRes.rows[0];
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Account not found");

    await deps.realm.issueCustomerSession(req, reply, user.id, { stepUp: true });
    return reply.status(200).send({ verified: true, user: formatSafeUser(user, deps.env.PII_ENCRYPTION_KEY_HEX) });
  });

  // Rate-limited Email-Only OTP Resend (60s cooldown, max 5/hour)
  app.post("/api/store/auth/otp/resend", async (req, reply) => {
    const body = parseOrThrow(OtpResendBodySchema, req.body, "Invalid request payload", true);
    const ip = summarizeIp(req.ip);
    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);

    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user) {
      return reply.status(200).send({ sent: true });
    }

    const recipient = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    const { challengeId, expiresAt } = await createAndDeliverEmailOtp(deps, {
      userId: user.id,
      purpose: body.purpose,
      recipient,
      recipientMasked: user.email_masked,
      destinationHmac: user.email_hmac,
    });

    return reply.status(200).send({ sent: true, challengeId, expiresAt: expiresAt.toISOString() });
  });

  // =========================================================
  // v1.2.0 Wave 3 (#33, 4A): 2-Step Login (Password -> 6-Digit PIN)
  // =========================================================

  // Step 1: Email + Password ONLY -> issues short-lived HttpOnly MFA challenge cookie (NO session cookie!)
  app.post("/api/store/auth/login/password", async (req, reply) => {
    const body = parseOrThrow(CustomerPasswordLoginSchema, req.body, "Invalid login credentials", true);
    const ip = summarizeIp(req.ip);
    const ipLimit = await deps.rateLimiter.consume(`rl:login-pw:ip:${ip}`, 30, 60);
    if (!ipLimit.allowed) {
      reply.header("Retry-After", String(ipLimit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many sign-in attempts; please try again shortly");
    }

    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);
    const acctLimit = await deps.rateLimiter.consume(`rl:login-pw:acct:${emailHmac}`, 10, 60);
    if (!acctLimit.allowed) {
      reply.header("Retry-After", String(acctLimit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many sign-in attempts for this account; wait a moment");
    }

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user || !user.password_hash) {
      await verifySecret(body.password, dummyPasswordHash);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const validPassword = await verifySecret(body.password, user.password_hash);
    if (!validPassword) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const pinCheck = await deps.pool.query<{ user_id: string }>(
      "SELECT user_id FROM auth_customer.pin_credentials WHERE user_id = $1 LIMIT 1",
      [user.id]
    );
    const mode: "pin_verify" | "pin_setup" =
      user.pin_setup_required || !pinCheck.rows[0] ? "pin_setup" : "pin_verify";

    await issueMfaChallengeCookie(reply, user, mode);
    return reply.status(200).send({
      mfaRequired: true,
      mode,
      emailMasked: user.email_masked,
      expiresInSeconds: MFA_TTL_SECONDS,
    });
  });

  // Safe status probe so page refresh / Google OAuth redirect can render Step 2 without URL tokens
  app.get("/api/store/auth/login/mfa-status", async (req, reply) => {
    const { record, ttl } = await peekMfaChallenge(req);
    return reply.status(200).send({
      active: true,
      mode: record.mode,
      emailMasked: record.emailMasked,
      expiresInSeconds: ttl,
    });
  });

  // Step 2a: Verify existing 6-digit PIN using HttpOnly MFA cookie -> atomic consume -> session cookie
  app.post("/api/store/auth/login/pin", async (req, reply) => {
    const body = parseOrThrow(PinVerifyStep2Schema, req.body, "Enter your 6-digit PIN", true);
    const ip = summarizeIp(req.ip);
    const ipLimit = await deps.rateLimiter.consume(`rl:pin:ip:${ip}`, 30, 60);
    if (!ipLimit.allowed) {
      reply.header("Retry-After", String(ipLimit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many PIN attempts; please try again shortly");
    }

    const { key, record, ttl } = await peekMfaChallenge(req);
    if (record.mode !== "pin_verify") {
      throw new AppError(400, "MFA_MODE_MISMATCH", "Please complete first-time PIN setup");
    }
    if (record.attempts >= MFA_MAX_ATTEMPTS) {
      await deps.redis.del(key);
      clearMfaCookie(reply);
      throw new AppError(429, "MFA_MAX_ATTEMPTS", "Maximum PIN attempts exceeded. Sign in again.");
    }

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
      [record.userId]
    );
    const user = userRes.rows[0];
    if (!user) {
      await deps.redis.del(key);
      clearMfaCookie(reply);
      throw new AppError(401, "INVALID_CREDENTIALS", "Account not found");
    }

    const pinRes = await deps.pool.query<PinCredentialRow>(
      "SELECT * FROM auth_customer.pin_credentials WHERE user_id = $1 LIMIT 1",
      [user.id]
    );
    const cred = pinRes.rows[0];
    if (!cred) {
      await verifySecret(body.pin, dummyPinHash);
      throw new AppError(400, "PIN_SETUP_REQUIRED", "Create your 6-digit PIN to continue");
    }

    if (cred.locked_until && cred.locked_until.getTime() > Date.now()) {
      const remainingSeconds = Math.ceil((cred.locked_until.getTime() - Date.now()) / 1000);
      throw new AppError(
        423,
        "PIN_LOCKED",
        "Account PIN is temporarily locked due to repeated failed attempts",
        { remainingSeconds, lockedUntil: cred.locked_until.toISOString() }
      );
    }

    const validPin = await verifySecret(body.pin, cred.pin_hash);
    if (!validPin) {
      const nextMfaAttempts = record.attempts + 1;
      if (nextMfaAttempts >= MFA_MAX_ATTEMPTS) {
        await deps.redis.del(key);
        clearMfaCookie(reply);
      } else {
        await deps.redis.set(
          key,
          JSON.stringify({ ...record, attempts: nextMfaAttempts }),
          "EX",
          Math.max(1, ttl)
        );
      }

      const upd = await deps.pool.query<{ failed_attempts: number; locked_until: Date | null }>(
        `UPDATE auth_customer.pin_credentials
         SET failed_attempts = CASE
               WHEN locked_until IS NOT NULL AND locked_until <= NOW() THEN 1
               ELSE failed_attempts + 1
             END,
             locked_until = CASE
               WHEN (
                 CASE
                   WHEN locked_until IS NOT NULL AND locked_until <= NOW() THEN 1
                   ELSE failed_attempts + 1
                 END
               ) >= $2 THEN NOW() + INTERVAL '15 minutes'
               ELSE NULL
             END,
             updated_at = NOW()
         WHERE user_id = $1
         RETURNING failed_attempts, locked_until`,
        [user.id, PIN_MAX_ATTEMPTS]
      );
      const row = upd.rows[0]!;
      if (row.locked_until) {
        await deps.redis.del(key);
        clearMfaCookie(reply);
        throw new AppError(
          423,
          "PIN_LOCKED",
          "5 consecutive failed PIN attempts. Account locked for 15 minutes.",
          {
            remainingSeconds: Math.ceil(PIN_LOCKOUT_MS / 1000),
            lockedUntil: row.locked_until.toISOString(),
          }
        );
      }
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid 6-digit PIN", {
        attemptsRemaining: Math.max(0, PIN_MAX_ATTEMPTS - row.failed_attempts),
      });
    }

    // Single-use atomic consume — prevents concurrent replay of the same MFA challenge
    const consumedJson = await deps.redis.getdel(key);
    if (!consumedJson) {
      clearMfaCookie(reply);
      throw new AppError(401, "MFA_INVALID_OR_USED", "Verification step was already used or expired");
    }

    await deps.pool.query(
      "UPDATE auth_customer.pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE user_id = $1",
      [user.id]
    );

    if (Date.now() - user.last_active_at.getTime() >= DORMANT_MS) {
      clearMfaCookie(reply);
      const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
      const { challengeId, expiresAt } = await createAndDeliverEmailOtp(deps, {
        userId: user.id,
        purpose: "dormant_verify",
        recipient: email,
        recipientMasked: user.email_masked,
        destinationHmac: user.email_hmac,
      });
      return reply.status(202).send({
        status: "dormant_email_otp_required",
        challengeId,
        emailMasked: user.email_masked,
        expiresAt: expiresAt.toISOString(),
      });
    }

    await deps.realm.issueCustomerSession(req, reply, user.id, { stepUp: true });
    clearMfaCookie(reply);
    const loginEmail = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    void deps.notifications
      .sendEmail({
        to: loginEmail,
        subject: "Security Alert: New sign-in to Alpha Universal Sneakers",
        text: `A sign-in to your account occurred from ${summarizeIp(req.ip)}. If this was not you, revoke the device in Settings > Security.`,
      })
      .catch(() => undefined);
    return reply.status(200).send({ user: formatSafeUser(user, deps.env.PII_ENCRYPTION_KEY_HEX) });
  });

  // Step 2b: First-time 6-digit PIN setup for newly registered or first-time Google OAuth users (4A)
  app.post("/api/store/auth/login/pin-setup", async (req, reply) => {
    const body = parseOrThrow(CustomerPinSetupConfirmSchema, req.body, "Invalid PIN setup input", true);
    const { key, record } = await peekMfaChallenge(req);
    if (record.mode !== "pin_setup") {
      throw new AppError(400, "MFA_MODE_MISMATCH", "PIN setup is not required for this sign-in");
    }

    const consumedJson = await deps.redis.getdel(key);
    if (!consumedJson) {
      clearMfaCookie(reply);
      throw new AppError(401, "MFA_INVALID_OR_USED", "Verification step was already used or expired");
    }

    const pinHash = await hashSecret(body.pin);
    const client = await deps.pool.connect();
    let updatedUser: CustomerUserRow | undefined;
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
         VALUES ($1,$2,0,NULL,NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           pin_hash = EXCLUDED.pin_hash,
           failed_attempts = 0,
           locked_until = NULL,
           updated_at = NOW()`,
        [record.userId, pinHash]
      );
      const userRes = await client.query<CustomerUserRow>(
        `UPDATE auth_customer.users
         SET pin_setup_required = FALSE, last_active_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [record.userId]
      );
      updatedUser = userRes.rows[0];
      if (!updatedUser) {
        throw new AppError(404, "USER_NOT_FOUND", "Account not found");
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await deps.realm.issueCustomerSession(req, reply, updatedUser.id, { stepUp: true });
    clearMfaCookie(reply);
    return reply.status(200).send({
      pinConfigured: true,
      user: formatSafeUser(updatedUser, deps.env.PII_ENCRYPTION_KEY_HEX),
    });
  });

  // Explicitly disable legacy single-step PIN login so attackers cannot bypass Step 1 (Password)
  app.post("/api/store/auth/pin/login", async (_req, reply) => {
    return reply.status(410).send({
      error: "TWO_STEP_LOGIN_REQUIRED",
      message: "Two-step login is required. Submit email and password at /api/store/auth/login/password first.",
    });
  });

  // =========================================================
  // v1.2.0 Wave 3 (#28, 4A): Hardened Google OAuth (PKCE + state + nonce)
  // =========================================================

  app.get("/api/store/auth/google/status", async (_req, reply) => {
    return reply.status(200).send({
      configured: isGoogleOAuthConfigured(deps.env),
    });
  });

  app.get<{ Querystring: { next?: string } }>("/api/store/auth/google", async (req, reply) => {
    if (!isGoogleOAuthConfigured(deps.env)) {
      return reply.status(503).send({
        error: "GOOGLE_OAUTH_UNCONFIGURED",
        message: "Google sign-in is not configured in this environment.",
      });
    }

    const nextPath = sanitizeNextPath(req.query?.next);
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const codeVerifier = randomBytes(32).toString("base64url");
    const codeChallenge = createHash("sha256").update(codeVerifier, "utf8").digest("base64url");

    await deps.redis.set(
      oauthStateRedisKey(state),
      JSON.stringify({ nonce, codeVerifier, nextPath }),
      "EX",
      OAUTH_STATE_TTL_SECONDS
    );
    appendSetCookie(
      reply,
      formatScopedCookie(oauthStateCookieName, state, OAUTH_STATE_TTL_SECONDS, "/api/store/auth/google", isProd)
    );

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", deps.env.GOOGLE_CLIENT_ID!);
    authUrl.searchParams.set("redirect_uri", deps.env.GOOGLE_CALLBACK_URL!);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("nonce", nonce);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("prompt", "select_account");

    return reply.redirect(authUrl.toString());
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/api/store/auth/google/callback",
    async (req, reply) => {
      if (!isGoogleOAuthConfigured(deps.env)) {
        return reply.status(503).send({
          error: "GOOGLE_OAUTH_UNCONFIGURED",
          message: "Google sign-in is not configured in this environment.",
        });
      }

      appendSetCookie(
        reply,
        formatScopedCookie(oauthStateCookieName, "", 0, "/api/store/auth/google", isProd)
      );

      if (req.query?.error) {
        return reply.redirect("/login?error=oauth_cancelled");
      }

      const code = req.query?.code?.trim();
      const state = req.query?.state?.trim();
      if (!code || !state) {
        return reply.status(400).send({
          error: "OAUTH_INVALID_CALLBACK",
          message: "Missing OAuth authorization code or state parameter.",
        });
      }

      const cookieState = readCookieValue(req, oauthStateCookieName);
      if (!cookieState || !safeTimingEqualStr(cookieState, state)) {
        return reply.status(403).send({
          error: "OAUTH_STATE_MISMATCH",
          message: "OAuth state validation failed.",
        });
      }

      const storedRaw = await deps.redis.getdel(oauthStateRedisKey(state));
      if (!storedRaw) {
        return reply.status(403).send({
          error: "OAUTH_STATE_MISMATCH",
          message: "OAuth state expired or was already used.",
        });
      }
      const stored = JSON.parse(storedRaw) as {
        nonce: string;
        codeVerifier: string;
        nextPath: string;
      };
      const safeNext = sanitizeNextPath(stored.nextPath);

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: deps.env.GOOGLE_CLIENT_ID!,
          client_secret: deps.env.GOOGLE_CLIENT_SECRET!,
          redirect_uri: deps.env.GOOGLE_CALLBACK_URL!,
          grant_type: "authorization_code",
          code_verifier: stored.codeVerifier,
        }).toString(),
        signal: AbortSignal.timeout(8_000),
      });
      if (!tokenRes.ok) {
        return reply.redirect("/login?error=oauth_failed");
      }
      const tokenBody = (await tokenRes.json()) as { id_token?: string };
      if (!tokenBody.id_token) {
        return reply.redirect("/login?error=oauth_failed");
      }

      const googleUser = await verifyGoogleIdToken(
        tokenBody.id_token,
        deps.env.GOOGLE_CLIENT_ID!,
        stored.nonce
      );
      const emailHmac = computeBlindIndex(googleUser.email, deps.env.PII_HMAC_KEY_HEX);

      // Lookup by google_sub first; link by email ONLY if existing local email is verified and unlinked.
      const userRes = await deps.pool.query<CustomerUserRow>(
        "SELECT * FROM auth_customer.users WHERE google_sub = $1 AND status = 'active' LIMIT 1",
        [googleUser.sub]
      );
      let user = userRes.rows[0];

      if (!user) {
        const byEmail = await deps.pool.query<CustomerUserRow>(
          "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
          [emailHmac]
        );
        const existing = byEmail.rows[0];
        if (existing) {
          if (!existing.email_verified) {
            return reply.redirect("/login?error=oauth_unverified_local_email");
          }
          if (existing.google_sub && existing.google_sub !== googleUser.sub) {
            return reply.redirect("/login?error=oauth_account_conflict");
          }
          const linked = await deps.pool.query<CustomerUserRow>(
            `UPDATE auth_customer.users
             SET google_sub = $2, updated_at = NOW()
             WHERE id = $1 AND (google_sub IS NULL OR google_sub = $2)
             RETURNING *`,
            [existing.id, googleUser.sub]
          );
          user = linked.rows[0];
        } else {
          const userId = `cst_${generateNonSequentialId(16)}`;
          const created = await deps.pool.query<CustomerUserRow>(
            `INSERT INTO auth_customer.users (
               id, full_name, email_enc, email_hmac, email_masked,
               phone_enc, phone_hmac, phone_masked, google_sub, password_hash, pin_setup_required,
               email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
             ) VALUES ($1,$2,$3,$4,$5,NULL,NULL,NULL,$6,NULL,TRUE,TRUE,FALSE,'v1.2',NOW(),'active',NOW())
             RETURNING *`,
            [
              userId,
              googleUser.name,
              encryptPii(googleUser.email, deps.env.PII_ENCRYPTION_KEY_HEX),
              emailHmac,
              maskEmail(googleUser.email),
              googleUser.sub,
            ]
          );
          user = created.rows[0];
        }
      }

      if (!user) {
        return reply.redirect("/login?error=oauth_failed");
      }

      const pinCheck = await deps.pool.query<{ user_id: string }>(
        "SELECT user_id FROM auth_customer.pin_credentials WHERE user_id = $1 LIMIT 1",
        [user.id]
      );
      const mode: "pin_verify" | "pin_setup" =
        user.pin_setup_required || !pinCheck.rows[0] ? "pin_setup" : "pin_verify";

      await issueMfaChallengeCookie(reply, user, mode);
      const stepParam = mode === "pin_setup" ? "pin-setup" : "pin";
      return reply.redirect(`/login?mfa=${stepParam}&next=${encodeURIComponent(safeNext)}`);
    }
  );

  // =========================================================
  // Authenticated PIN Setup, Dormant Gate, PIN Reset & Logout
  // =========================================================

  app.post("/api/store/auth/pin/setup", async (req, reply) => {
    const { user, session } = await deps.realm.requireCustomerSession(req, {
      requireFreshStepUp: true,
    });
    const body = parseOrThrow(PinSetupBodySchema, req.body, "Invalid request payload", true);
    const pinHash = await hashSecret(body.pin);

    await deps.pool.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,0,NULL,NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         pin_hash = EXCLUDED.pin_hash,
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = NOW()`,
      [user.id, pinHash]
    );
    await deps.pool.query(
      "UPDATE auth_customer.users SET pin_setup_required = FALSE, updated_at = NOW() WHERE id = $1",
      [user.id]
    );
    await deps.pool.query(
      "UPDATE auth_customer.sessions SET last_step_up_at = NOW() WHERE id = $1",
      [session.id]
    );
    const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    void deps.notifications
      .sendEmail({
        to: email,
        subject: "Security Alert: Your Alpha Universal Sneakers PIN was updated",
        text: "Your 6-digit login PIN was just changed. If this was not you, reset your PIN immediately via Email OTP.",
      })
      .catch(() => undefined);
    return reply.status(200).send({ pinConfigured: true });
  });

  app.post("/api/store/auth/dormant/verify", async (req, reply) => {
    const body = parseOrThrow(OtpVerifyBodySchema, req.body, "Invalid request payload", true);
    const challenge = await verifyOtpChallenge(deps.pool, body.challengeId, body.code, [
      "dormant_verify",
    ]);
    if (!challenge.user_id) {
      throw new AppError(422, "OTP_INVALID_USER", "Challenge has no associated user");
    }

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
      [challenge.user_id]
    );
    const user = userRes.rows[0];
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Account not found");

    await deps.realm.issueCustomerSession(req, reply, user.id, { stepUp: true });
    return reply.status(200).send({ verified: true, user: formatSafeUser(user, deps.env.PII_ENCRYPTION_KEY_HEX) });
  });

  // Email-Only PIN Reset via OTP recovery
  app.post("/api/store/auth/pin/reset-request", async (req, reply) => {
    const body = parseOrThrow(PinResetRequestSchema, req.body, "Invalid request payload", true);
    const ip = summarizeIp(req.ip);
    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);
    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user) return reply.status(200).send({ sent: true });

    const recipient = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    const { challengeId, expiresAt } = await createAndDeliverEmailOtp(deps, {
      userId: user.id,
      purpose: "pin_reset",
      recipient,
      recipientMasked: user.email_masked,
      destinationHmac: user.email_hmac,
    });
    return reply.status(200).send({ sent: true, challengeId, expiresAt: expiresAt.toISOString() });
  });

  app.post("/api/store/auth/pin/reset-confirm", async (req, reply) => {
    const body = parseOrThrow(PinResetConfirmSchema, req.body, "Invalid request payload", true);
    const challenge = await verifyOtpChallenge(deps.pool, body.challengeId, body.code, [
      "pin_reset",
    ]);
    if (!challenge.user_id) {
      throw new AppError(422, "OTP_INVALID_USER", "Challenge has no associated user");
    }

    const pinHash = await hashSecret(body.newPin);
    await deps.pool.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,0,NULL,NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         pin_hash = EXCLUDED.pin_hash,
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = NOW()`,
      [challenge.user_id, pinHash]
    );
    await deps.pool.query(
      "UPDATE auth_customer.users SET pin_setup_required = FALSE, updated_at = NOW() WHERE id = $1",
      [challenge.user_id]
    );
    await deps.pool.query(
      "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [challenge.user_id]
    );
    return reply.status(200).send({ pinReset: true });
  });

  app.post("/api/store/auth/step-up", async (req, reply) => {
    const { user, session } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(z.object({ pin: z.string().regex(/^\d{6}$/) }), req.body, "Invalid request payload", true);
    const pinRes = await deps.pool.query<PinCredentialRow>(
      "SELECT * FROM auth_customer.pin_credentials WHERE user_id = $1 LIMIT 1",
      [user.id]
    );
    const cred = pinRes.rows[0];
    if (!cred || !(await verifySecret(body.pin, cred.pin_hash))) {
      throw new AppError(401, "INVALID_PIN", "Invalid PIN for step-up verification");
    }
    await deps.pool.query(
      "UPDATE auth_customer.sessions SET last_step_up_at = NOW(), last_active_at = NOW() WHERE id = $1",
      [session.id]
    );
    return reply.status(200).send({ stepUpVerified: true });
  });

  app.post("/api/store/auth/logout", async (req, reply) => {
    const resolved = await deps.realm.resolveCustomerSession(req);
    if (resolved) {
      await deps.pool.query(
        "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE id = $1",
        [resolved.session.id]
      );
    }
    clearMfaCookie(reply);
    deps.realm.clearCustomerCookie(reply);
    return reply.status(200).send({ loggedOut: true });
  });
}
