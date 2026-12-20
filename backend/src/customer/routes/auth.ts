import { randomInt } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  CustomerPinSchema,
  CustomerRegisterSchema,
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
  maskEmail,
  maskPhone,
  normalizeIndonesianPhone,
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

const PinLoginBodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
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
  channel: "email" | "sms" | "whatsapp";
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

function generateSixDigitOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid request payload",
      { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }
    );
  }
  return parsed.data;
}

function formatSafeUser(user: CustomerUserRow) {
  return {
    id: user.id,
    fullName: user.full_name,
    emailMasked: user.email_masked,
    phoneMasked: user.phone_masked,
    emailVerified: user.email_verified,
    phoneVerified: user.phone_verified,
    termsVersion: user.terms_version,
    themePreference: user.theme_preference,
    lastActiveAt: user.last_active_at.toISOString(),
  };
}

export interface CustomerAuthRouteDeps {
  env: AppEnv;
  pool: Pool;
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
      `Please wait ${cooldown.retryAfterSeconds}s before requesting another OTP`
    );
  }

  const hourlyDest = await rateLimiter.consume(`rl:otp:hr:${destinationHmac}`, OTP_MAX_PER_HOUR, 3600);
  if (!hourlyDest.allowed) {
    reply.header("Retry-After", String(hourlyDest.retryAfterSeconds));
    throw new AppError(429, "OTP_RATE_LIMIT", "Hourly OTP limit reached for this destination");
  }

  const hourlyIp = await rateLimiter.consume(`rl:otp:ip:${ip}`, OTP_MAX_PER_HOUR * 4, 3600);
  if (!hourlyIp.allowed) {
    reply.header("Retry-After", String(hourlyIp.retryAfterSeconds));
    throw new AppError(429, "OTP_RATE_LIMIT", "Hourly OTP limit reached for this IP");
  }
}

async function createAndDeliverOtp(
  deps: CustomerAuthRouteDeps,
  params: {
    userId: string;
    channel: "email" | "sms" | "whatsapp";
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
     ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      challengeId,
      params.userId,
      params.destinationHmac,
      params.channel,
      params.purpose,
      codeHash,
      expiresAt.toISOString(),
    ]
  );

  await deps.notifications.sendOtp({
    channel: params.channel,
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
    throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum OTP verification attempts exceeded");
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
      throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum OTP verification attempts exceeded");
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
  // Constant-time anti-enumeration dummy hash computed once per instance.
  const dummyPinHash = await hashSecret("849201");

  // Explicit Better Auth passthrough (never expose default /sign-up/email bypassing FR-03).
  app.get("/api/store/auth/ok", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  app.get("/api/store/auth/get-session", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  app.post("/api/store/auth/sign-out", (req, reply) => forwardToBetterAuth(req, reply, deps.realm));
  app.all("/api/store/auth/passkey/*", async (req, reply) => {
    if (req.url.includes("/passkey/verify-authentication") && req.method === "POST") {
      const url = `${deps.realm.allowedOrigins[0]}${req.raw.url ?? req.url}`;
      const webRes = await deps.realm.auth.handler(
        new Request(url, {
          method: req.method,
          headers: deps.realm.headersFromFastify(req),
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        })
      );
      if (webRes.status === 200) {
        const cloned = (await webRes.clone().json().catch(() => null)) as {
          session?: { token?: string; userId?: string };
        } | null;
        if (cloned?.session?.userId) {
          const userRes = await deps.pool.query<CustomerUserRow>(
            "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
            [cloned.session.userId]
          );
          const user = userRes.rows[0];
          if (user && Date.now() - user.last_active_at.getTime() >= DORMANT_MS) {
            if (cloned.session.token) {
              await deps.pool.query(
                "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE token_hash = $1",
                [sha256Hex(cloned.session.token)]
              );
            }
            const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
            const { challengeId, expiresAt } = await createAndDeliverOtp(deps, {
              userId: user.id,
              channel: "email",
              purpose: "dormant_verify",
              recipient: email,
              recipientMasked: user.email_masked,
              destinationHmac: user.email_hmac,
            });
            deps.realm.clearCustomerCookie(reply);
            return reply.status(202).send({
              status: "dormant_email_otp_required",
              challengeId,
              emailMasked: user.email_masked,
              expiresAt: expiresAt.toISOString(),
            });
          }
          if (user) {
            await deps.pool.query(
              "UPDATE auth_customer.users SET last_active_at = NOW(), updated_at = NOW() WHERE id = $1",
              [user.id]
            );
          }
        }
      }
      reply.status(webRes.status);
      webRes.headers.forEach((val, key) => {
        if (key.toLowerCase() === "set-cookie") return;
        reply.header(key, val);
      });
      const sc =
        typeof (webRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === "function"
          ? (webRes.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
          : [];
      if (sc.length > 0) reply.header("Set-Cookie", sc);
      return reply.send(await webRes.text());
    }
    return forwardToBetterAuth(req, reply, deps.realm);
  });

  // FR-03: Customer Registration with mandatory T&C + encrypted PII + multi-channel OTP
  app.post("/api/store/auth/register", async (req, reply) => {
    const body = parseOrThrow(CustomerRegisterSchema, req.body);
    const ip = summarizeIp(req.ip);
    const emailNormalized = body.email.trim().toLowerCase();
    const phoneNormalized = normalizeIndonesianPhone(body.phone);
    const emailHmac = computeBlindIndex(emailNormalized, deps.env.PII_HMAC_KEY_HEX);
    const phoneHmac = computeBlindIndex(phoneNormalized, deps.env.PII_HMAC_KEY_HEX);

    const existing = await deps.pool.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_hmac = $1 OR phone_hmac = $2 LIMIT 1",
      [emailHmac, phoneHmac]
    );
    if (existing.rows[0]) {
      throw new AppError(409, "ACCOUNT_EXISTS", "An account with those details already exists");
    }

    const destinationHmac = body.otpChannel === "email" ? emailHmac : phoneHmac;
    await enforceOtpSendLimits(deps.rateLimiter, reply, destinationHmac, ip);

    const userId = `cst_${generateNonSequentialId(16)}`;
    const emailMasked = maskEmail(emailNormalized);
    const phoneMasked = maskPhone(phoneNormalized);
    const termsAcceptedAt = new Date();

    await deps.pool.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, email_verified, phone_verified,
         terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,FALSE,'v1.0',$9,'active',NOW())`,
      [
        userId,
        body.fullName,
        encryptPii(emailNormalized, deps.env.PII_ENCRYPTION_KEY_HEX),
        emailHmac,
        emailMasked,
        encryptPii(phoneNormalized, deps.env.PII_ENCRYPTION_KEY_HEX),
        phoneHmac,
        phoneMasked,
        termsAcceptedAt.toISOString(),
      ]
    );

    const { challengeId, expiresAt } = await createAndDeliverOtp(deps, {
      userId,
      channel: body.otpChannel,
      purpose: "signup",
      recipient: body.otpChannel === "email" ? emailNormalized : phoneNormalized,
      recipientMasked: body.otpChannel === "email" ? emailMasked : phoneMasked,
      destinationHmac,
    });

    return reply.status(201).send({
      userId,
      challengeId,
      channel: body.otpChannel,
      emailMasked,
      phoneMasked,
      termsVersion: "v1.0",
      termsAcceptedAt: termsAcceptedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
  });

  // FR-03: OTP Verification -> marks contact verified & issues HttpOnly SameSite=Lax session
  app.post("/api/store/auth/otp/verify", async (req, reply) => {
    const body = parseOrThrow(OtpVerifyBodySchema, req.body);
    const challenge = await verifyOtpChallenge(deps.pool, body.challengeId, body.code, [
      "signup",
      "step_up",
    ]);
    if (!challenge.user_id) {
      throw new AppError(422, "OTP_INVALID_USER", "Challenge has no associated user");
    }

    if (challenge.purpose === "signup") {
      if (challenge.channel === "email") {
        await deps.pool.query(
          "UPDATE auth_customer.users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1",
          [challenge.user_id]
        );
      } else {
        await deps.pool.query(
          "UPDATE auth_customer.users SET phone_verified = TRUE, updated_at = NOW() WHERE id = $1",
          [challenge.user_id]
        );
      }
    }

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
      [challenge.user_id]
    );
    const user = userRes.rows[0];
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Account not found");

    await deps.realm.issueCustomerSession(req, reply, user.id, { stepUp: true });
    return reply.status(200).send({ verified: true, user: formatSafeUser(user) });
  });

  // FR-03: Rate-limited OTP Resend (60s cooldown, max 5/hour)
  app.post("/api/store/auth/otp/resend", async (req, reply) => {
    const body = parseOrThrow(OtpResendBodySchema, req.body);
    const ip = summarizeIp(req.ip);
    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);

    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user) {
      // Constant generic response avoids user enumeration.
      return reply.status(200).send({ sent: true });
    }

    const recipient =
      body.channel === "email"
        ? decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX)
        : decryptPii(user.phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    const recipientMasked = body.channel === "email" ? user.email_masked : user.phone_masked;
    const { challengeId, expiresAt } = await createAndDeliverOtp(deps, {
      userId: user.id,
      channel: body.channel,
      purpose: body.purpose,
      recipient,
      recipientMasked,
      destinationHmac: body.channel === "email" ? user.email_hmac : user.phone_hmac,
    });

    return reply.status(200).send({ sent: true, challengeId, expiresAt: expiresAt.toISOString() });
  });

  // FR-04: 6-Digit PIN Setup (authenticated + fresh step-up)
  app.post("/api/store/auth/pin/setup", async (req, reply) => {
    const { user, session } = await deps.realm.requireCustomerSession(req, {
      requireFreshStepUp: true,
    });
    const body = parseOrThrow(PinSetupBodySchema, req.body);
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
      "UPDATE auth_customer.sessions SET last_step_up_at = NOW() WHERE id = $1",
      [session.id]
    );
    const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    void deps.notifications
      .sendEmail({
        to: email,
        subject: "Security Alert: Your Alpha Universal Sneakers PIN was updated",
        text: "Your 6-digit login PIN was just changed. If this was not you, reset your PIN immediately via OTP.",
      })
      .catch(() => undefined);
    return reply.status(200).send({ pinConfigured: true });
  });

  // FR-04: 6-Digit PIN Login (5-fail -> 15m 423 Locked, >= 30d dormant -> 202 Email OTP gate)
  app.post("/api/store/auth/pin/login", async (req, reply) => {
    const body = parseOrThrow(PinLoginBodySchema, req.body);
    const ip = summarizeIp(req.ip);
    const ipLimit = await deps.rateLimiter.consume(`rl:pin:ip:${ip}`, 30, 60);
    if (!ipLimit.allowed) {
      reply.header("Retry-After", String(ipLimit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many login attempts; please try again shortly");
    }

    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);
    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user) {
      await verifySecret(body.pin, dummyPinHash);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or PIN");
    }

    const pinRes = await deps.pool.query<PinCredentialRow>(
      "SELECT * FROM auth_customer.pin_credentials WHERE user_id = $1 LIMIT 1",
      [user.id]
    );
    const cred = pinRes.rows[0];
    if (!cred) {
      await verifySecret(body.pin, dummyPinHash);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or PIN");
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
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or PIN", {
        attemptsRemaining: Math.max(0, PIN_MAX_ATTEMPTS - row.failed_attempts),
      });
    }

    // Valid PIN: clear any prior failure count.
    await deps.pool.query(
      "UPDATE auth_customer.pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE user_id = $1",
      [user.id]
    );

    // 30-day dormant check: require mandatory Email OTP before issuing any session cookie.
    if (Date.now() - user.last_active_at.getTime() >= DORMANT_MS) {
      const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
      const { challengeId, expiresAt } = await createAndDeliverOtp(deps, {
        userId: user.id,
        channel: "email",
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
    const loginEmail = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    void deps.notifications
      .sendEmail({
        to: loginEmail,
        subject: "Security Alert: New sign-in to Alpha Universal Sneakers",
        text: `A sign-in to your account occurred from ${summarizeIp(req.ip)}. If this was not you, revoke the device in Settings > Security.`,
      })
      .catch(() => undefined);
    return reply.status(200).send({ user: formatSafeUser(user) });
  });

  // FR-04: Dormant 30-day Email OTP double-verification -> issues full session
  app.post("/api/store/auth/dormant/verify", async (req, reply) => {
    const body = parseOrThrow(OtpVerifyBodySchema, req.body);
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
    return reply.status(200).send({ verified: true, user: formatSafeUser(user) });
  });

  // FR-04: PIN Reset via OTP recovery
  app.post("/api/store/auth/pin/reset-request", async (req, reply) => {
    const body = parseOrThrow(PinResetRequestSchema, req.body);
    const ip = summarizeIp(req.ip);
    const emailHmac = computeBlindIndex(body.email, deps.env.PII_HMAC_KEY_HEX);
    await enforceOtpSendLimits(deps.rateLimiter, reply, emailHmac, ip);

    const userRes = await deps.pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
      [emailHmac]
    );
    const user = userRes.rows[0];
    if (!user) return reply.status(200).send({ sent: true });

    const recipient =
      body.channel === "email"
        ? decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX)
        : decryptPii(user.phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
    const { challengeId, expiresAt } = await createAndDeliverOtp(deps, {
      userId: user.id,
      channel: body.channel,
      purpose: "pin_reset",
      recipient,
      recipientMasked: body.channel === "email" ? user.email_masked : user.phone_masked,
      destinationHmac: body.channel === "email" ? user.email_hmac : user.phone_hmac,
    });
    return reply.status(200).send({ sent: true, challengeId, expiresAt: expiresAt.toISOString() });
  });

  app.post("/api/store/auth/pin/reset-confirm", async (req, reply) => {
    const body = parseOrThrow(PinResetConfirmSchema, req.body);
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
      "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [challenge.user_id]
    );
    return reply.status(200).send({ pinReset: true });
  });

  // FR-04: Step-up authentication via fresh PIN verification (5m window)
  app.post("/api/store/auth/step-up", async (req, reply) => {
    const { user, session } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(z.object({ pin: z.string().regex(/^\d{6}$/) }), req.body);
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
    deps.realm.clearCustomerCookie(reply);
    return reply.status(200).send({ loggedOut: true });
  });
}
