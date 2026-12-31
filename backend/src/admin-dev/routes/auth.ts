import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { z } from "zod";
import { StaffPasswordSchema, TotpCodeSchema } from "@aus/shared/contracts/auth";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  ACTIVE_RESPONDERS_REDIS_KEY,
  AppError,
  decryptPii,
  encryptPii,
  generateNonSequentialId,
  hashSecret,
  parseOrThrow,
  sha256Hex,
  summarizeIp,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import {
  consumeStaffVerificationCode,
  issueStaffVerificationCode,
} from "../staff-otp.js";
import {
  ROLE_IDLE_TIMEOUT_MINUTES,
  type StaffAccountRow,
  type StaffAuthRealm,
} from "../auth-realm.js";
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateTotpSecretBase32,
  TOTP_REPLAY_TTL_SECONDS,
  verifyTotpWindow,
} from "../totp.js";

const OPS_MFA_TTL_SECONDS = 5 * 60;
const OPS_MFA_MAX_ATTEMPTS = 5;
const OPS_TOTP_PENDING_TTL_SECONDS = 10 * 60;
const OPS_LOGIN_LOCK_SECONDS = 15 * 60;
const OPS_LOGIN_MAX_FAILS = 10;

export interface StaffAuthRoutesDeps {
  env: AppEnv;
  pool: Pool;
  redis: Redis;
  realm: StaffAuthRealm;
  notifications: INotificationDeliveryAdapter;
  rateLimiter: IRateLimitStoreAdapter;
}

const SendVerificationSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

const VerifyEmailSchema = z.object({
  token: z.string().trim().min(12).max(128),
  password: StaffPasswordSchema,
});

const TotpSetupConfirmSchema = z.object({
  totpCode: TotpCodeSchema,
  acknowledgedBackupCodes: z.literal(true, {
    errorMap: () => ({ message: "You must acknowledge saving your 8 single-use backup codes" }),
  }),
});

const TotpSetupVerifySchema = z.object({
  totpCode: TotpCodeSchema,
  acknowledgedBackupCodes: z.boolean().optional(),
});

const StaffLoginPasswordSchema = z
  .object({
    identifier: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(1).max(128),
  })
  .refine((d) => Boolean(d.identifier || d.email), {
    message: "Email or username is required",
  });

const StaffLoginTotpSchema = z.object({
  code: z.string().trim().min(6).max(16),
});

const StaffLoginSchema = z
  .object({
    identifier: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(1).max(128),
    code: z.string().trim().min(6).max(16).optional(),
  })
  .refine((d) => Boolean(d.identifier || d.email), {
    message: "Email or username is required",
  });

const PasswordCodeRequestSchema = z.object({}).default({});

const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    verificationCode: z.string().regex(/^\d{6}$/, "Enter the 6-digit email verification code"),
    newPassword: StaffPasswordSchema,
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    path: ["newPassword"],
    message: "New password must be different from your current password",
  });

const HeartbeatSchema = z
  .object({
    status: z.enum(["online", "idle"]).default("online"),
  })
  .default({ status: "online" });

function readCookieValue(req: FastifyRequest, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function appendSetCookie(reply: FastifyReply, cookie: string): void {
  const existing = reply.getHeader("set-cookie");
  if (!existing) {
    reply.header("Set-Cookie", cookie);
    return;
  }
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
  reply.header("Set-Cookie", [...list, cookie]);
}

function formatMfaCookie(name: string, value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/api/ops/auth",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function formatStaffProfile(staff: StaffAccountRow) {
  const totpReminderRequired =
    staff.status === "active" && staff.email_verified && !staff.totp_enabled;
  return {
    id: staff.id,
    fullName: staff.full_name,
    username: staff.username ?? staff.email.split("@")[0] ?? "",
    email: staff.email,
    role: staff.role,
    status: staff.status,
    emailVerified: staff.email_verified,
    totpEnabled: staff.totp_enabled,
    totpEnrolled: staff.totp_enabled,
    totpReminderRequired,
    totpEnrolledAt: staff.totp_enrolled_at ? new Date(staff.totp_enrolled_at).toISOString() : null,
    themePreference: staff.theme_preference,
    presenceStatus: staff.presence_status,
    idleTimeoutMinutes: ROLE_IDLE_TIMEOUT_MINUTES[staff.role],
    lastSeenAt: staff.last_seen_at ? new Date(staff.last_seen_at).toISOString() : null,
    lastSeenWib: staff.last_seen_at ? formatDateWib(staff.last_seen_at, true) : null,
  };
}

export async function verifyTotpWithSecret(
  deps: Pick<StaffAuthRoutesDeps, "pool" | "redis">,
  staff: StaffAccountRow,
  secretBase32: string,
  code: string,
  nowMs = Date.now()
): Promise<number> {
  const matchedStep = verifyTotpWindow(secretBase32, code, nowMs);
  if (matchedStep === null) {
    throw new AppError(401, "INVALID_TOTP", "Invalid Google Authenticator TOTP code");
  }

  // TOTP replay protection stored in Redis 7 for the full ±1 step window (90s) and enforced monotonically in DB
  const codeReplayKey = `totp:replay:${staff.id}:${code}`;
  const stepReplayKey = `totp:step:${staff.id}:${matchedStep}`;

  const acquiredCode = await deps.redis.set(
    codeReplayKey,
    String(matchedStep),
    "EX",
    TOTP_REPLAY_TTL_SECONDS,
    "NX"
  );
  if (acquiredCode !== "OK") {
    throw new AppError(
      409,
      "REPLAYED_TOTP",
      "TOTP code was already used within the active 90-second window"
    );
  }

  const acquiredStep = await deps.redis.set(
    stepReplayKey,
    code,
    "EX",
    TOTP_REPLAY_TTL_SECONDS,
    "NX"
  );
  if (acquiredStep !== "OK") {
    throw new AppError(
      409,
      "REPLAYED_TOTP",
      "A TOTP code for this 30-second window was already consumed"
    );
  }

  if (staff.last_totp_step !== null && Number(staff.last_totp_step) >= matchedStep) {
    throw new AppError(409, "REPLAYED_TOTP", "TOTP step was already consumed");
  }

  const updated = await deps.pool.query(
    "UPDATE auth_staff.staff_accounts SET last_totp_step = $2, updated_at = NOW() WHERE id = $1 AND (last_totp_step IS NULL OR last_totp_step < $2)",
    [staff.id, matchedStep]
  );
  if (updated.rowCount === 0) {
    throw new AppError(409, "REPLAYED_TOTP", "TOTP step was already consumed");
  }

  return matchedStep;
}

export async function verifyAndConsumeStaffTotp(
  deps: Pick<StaffAuthRoutesDeps, "env" | "pool" | "redis">,
  staff: StaffAccountRow,
  code: string
): Promise<number> {
  if (!staff.totp_secret_enc) {
    throw new AppError(403, "ONBOARDING_TOTP_REQUIRED", "TOTP secret is not configured");
  }
  const secretBase32 = decryptPii(staff.totp_secret_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
  return verifyTotpWithSecret(deps, staff, secretBase32, code);
}

async function consumeStaffSecondFactor(
  deps: Pick<StaffAuthRoutesDeps, "env" | "pool" | "redis">,
  staff: StaffAccountRow,
  rawCode: string
): Promise<void> {
  const cleanCode = rawCode.trim().toUpperCase();
  if (/^\d{6}$/.test(cleanCode)) {
    await verifyAndConsumeStaffTotp(deps, staff, cleanCode);
    return;
  }
  if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(cleanCode)) {
    const codesRes = await deps.pool.query<{ id: string; code_hash: string }>(
      "SELECT id, code_hash FROM auth_staff.totp_backup_codes WHERE staff_id = $1 AND used_at IS NULL",
      [staff.id]
    );
    let matchedId: string | null = null;
    for (const row of codesRes.rows) {
      const ok = await verifySecret(cleanCode, row.code_hash);
      if (ok && matchedId === null) {
        matchedId = row.id;
      }
    }
    if (!matchedId) {
      throw new AppError(401, "INVALID_BACKUP_CODE", "Backup code is invalid or already used");
    }
    const consumeRes = await deps.pool.query(
      "UPDATE auth_staff.totp_backup_codes SET used_at = NOW() WHERE id = $1 AND used_at IS NULL",
      [matchedId]
    );
    if ((consumeRes.rowCount ?? 0) === 0) {
      throw new AppError(401, "INVALID_BACKUP_CODE", "Backup code was already consumed");
    }
    return;
  }
  throw new AppError(
    422,
    "INVALID_SECOND_FACTOR_FORMAT",
    "Provide a 6-digit TOTP code or single-use backup code (XXXX-XXXX)"
  );
}

async function findStaffByIdentifier(pool: Pool, rawIdentifier: string): Promise<StaffAccountRow | undefined> {
  const normalized = rawIdentifier.trim().toLowerCase();
  const res = await pool.query<StaffAccountRow>(
    `SELECT * FROM auth_staff.staff_accounts
     WHERE LOWER(email) = $1 OR LOWER(username) = $1
     LIMIT 1`,
    [normalized]
  );
  return res.rows[0];
}

export async function registerStaffAuthRoutes(
  app: FastifyInstance,
  deps: StaffAuthRoutesDeps
): Promise<void> {
  const dummyPasswordHash = await hashSecret("DummyStaff!FallbackPass2026"); // gitleaks:allow

  app.post("/api/ops/auth/onboarding/send-verification", async (req, reply) => {
    const body = parseOrThrow(SendVerificationSchema, req.body, "Invalid request payload", true);
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:ops:onboard:${ip}`, 10, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many verification email requests");
    }

    const staffRes = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [body.email]
    );
    const staff = staffRes.rows[0];
    if (staff && staff.status !== "suspended" && !staff.email_verified) {
      const rawToken = generateNonSequentialId(32);
      const tokenId = `onb_${generateNonSequentialId(18)}`;
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await deps.pool.query(
        `INSERT INTO auth_staff.onboarding_tokens (id, staff_id, token_hash, expires_at)
         VALUES ($1,$2,$3,$4)`,
        [tokenId, staff.id, sha256Hex(rawToken), expiresAt.toISOString()]
      );

      const baseOrigin = deps.realm.allowedOrigins[0]!;
      const verifyUrl = `${baseOrigin}/admin/verify?token=${encodeURIComponent(rawToken)}`;
      await deps.notifications.sendEmail({
        to: staff.email,
        subject: "Alpha Universal Sneakers Operations — Complete 24-Hour Email Verification",
        text: [
          `Hello ${staff.full_name},`,
          "",
          `Verify your staff email and set your password within 24 hours: ${verifyUrl}`,
          `Expires: ${formatDateWib(expiresAt, true)}`,
        ].join("\n"),
      });
    }

    return { sent: true, expiresInHours: 24 };
  });

  app.post("/api/ops/auth/verify-email", async (req, reply) => {
    const body = parseOrThrow(VerifyEmailSchema, req.body, "Invalid request payload", true);
    const tokenHash = sha256Hex(body.token);

    const tokRes = await deps.pool.query<{
      id: string;
      staff_id: string;
      expires_at: Date;
      consumed_at: Date | null;
    }>(
      `SELECT id, staff_id, expires_at, consumed_at
       FROM auth_staff.onboarding_tokens
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    const tok = tokRes.rows[0];
    if (!tok || tok.consumed_at) {
      throw new AppError(401, "INVALID_ONBOARDING_TOKEN", "Invalid or already consumed verification token");
    }
    if (new Date(tok.expires_at).getTime() <= Date.now()) {
      throw new AppError(401, "EXPIRED_ONBOARDING_TOKEN", "Verification link expired (24-hour window)");
    }

    const passwordHash = await hashSecret(body.password);
    const client = await deps.pool.connect();
    let updatedStaff: StaffAccountRow | undefined;
    try {
      await client.query("BEGIN");
      const consumeRes = await client.query(
        `UPDATE auth_staff.onboarding_tokens
         SET consumed_at = NOW()
         WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW()`,
        [tok.id]
      );
      if ((consumeRes.rowCount ?? 0) === 0) {
        throw new AppError(401, "INVALID_ONBOARDING_TOKEN", "Verification token already consumed");
      }

      const staffUpd = await client.query<StaffAccountRow>(
        `UPDATE auth_staff.staff_accounts
         SET email_verified = TRUE,
             password_hash = $2,
             updated_at = NOW()
         WHERE id = $1 AND status <> 'suspended'
         RETURNING *`,
        [tok.staff_id, passwordHash]
      );
      updatedStaff = staffUpd.rows[0];
      if (!updatedStaff) {
        throw new AppError(403, "ACCOUNT_SUSPENDED", "Staff account is unavailable");
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const issued = await deps.realm.issueStaffSession(req, reply, updatedStaff.id, {
      totpVerified: false,
    });
    return {
      emailVerified: true,
      totpSetupRequired: !updatedStaff.totp_enabled,
      sessionId: issued.sessionId,
      staff: formatStaffProfile(updatedStaff),
    };
  });

  app.post("/api/ops/auth/totp/provision", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowPendingTotp: true,
    });
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Verify email before provisioning TOTP");
    }
    if (staff.totp_enabled) {
      throw new AppError(409, "TOTP_ALREADY_ENABLED", "Google Authenticator TOTP is already active");
    }

    const secret = generateTotpSecretBase32();
    const secretEnc = encryptPii(secret, deps.env.PII_ENCRYPTION_KEY_HEX);
    const backupCodes = generateBackupCodes(8);
    const hashedCodes = await Promise.all(backupCodes.map((c) => hashSecret(c)));

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE auth_staff.staff_accounts
         SET totp_secret_enc = $2, totp_enabled = FALSE, updated_at = NOW()
         WHERE id = $1`,
        [staff.id, secretEnc]
      );
      await client.query(
        "UPDATE auth_staff.totp_backup_codes SET used_at = NOW() WHERE staff_id = $1 AND used_at IS NULL",
        [staff.id]
      );
      for (const codeHash of hashedCodes) {
        await client.query(
          `INSERT INTO auth_staff.totp_backup_codes (id, staff_id, code_hash)
           VALUES ($1,$2,$3)`,
          [`bkp_${generateNonSequentialId(18)}`, staff.id, codeHash]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return {
      secret,
      otpauthUri: buildOtpAuthUri(staff.email, secret),
      backupCodes,
    };
  });

  app.post("/api/ops/auth/totp/setup", async (req, reply) => {
    const { staff, session } = await deps.realm.requireStaffSession(req, reply, {
      allowPendingTotp: true,
    });
    const body = parseOrThrow(TotpSetupConfirmSchema, req.body, "Invalid request payload", true);
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Verify email before activating TOTP");
    }
    if (!staff.totp_secret_enc) {
      throw new AppError(422, "TOTP_NOT_PROVISIONED", "Provision TOTP secret first");
    }

    await verifyAndConsumeStaffTotp(deps, staff, body.totpCode);

    const upd = await deps.pool.query<StaffAccountRow>(
      `UPDATE auth_staff.staff_accounts
       SET totp_enabled = TRUE,
           status = 'active',
           presence_status = 'online',
           last_seen_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [staff.id]
    );
    await deps.pool.query(
      "UPDATE auth_staff.staff_sessions SET totp_verified = TRUE, last_activity_at = NOW() WHERE id = $1",
      [session.id]
    );

    return {
      totpEnabled: true,
      status: "active",
      staff: formatStaffProfile(upd.rows[0]!),
    };
  });

  const mfaCookieName =
    deps.env.NODE_ENV === "production" ? "__Secure-aus_staff_mfa" : "aus_staff_mfa";
  const isSecure = deps.env.NODE_ENV === "production";

  async function registerActiveResponder(staff: StaffAccountRow): Promise<void> {
    if (staff.role === "ordinary_admin" || staff.role === "admin_manager") {
      await deps.redis
        .hset(
          ACTIVE_RESPONDERS_REDIS_KEY,
          staff.id,
          JSON.stringify({
            displayName: staff.full_name,
            roleLabel: staff.role === "admin_manager" ? "Manager" : "Staff",
          })
        )
        .catch(() => undefined);
    }
  }

  async function handleStep1PasswordLogin(
    req: FastifyRequest,
    reply: FastifyReply,
    identifierRaw: string,
    password: string
  ) {
    const ip = summarizeIp(req.ip);
    const identifier = identifierRaw.trim().toLowerCase();
    const limit = await deps.rateLimiter.consume(`rl:ops:login:${ip}`, 25, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many staff login attempts");
    }

    const failKey = `ops:login:fail:${sha256Hex(identifier)}`;
    const failCount = Number((await deps.redis.get(failKey)) ?? "0");
    if (failCount >= OPS_LOGIN_MAX_FAILS) {
      throw new AppError(423, "ACCOUNT_LOCKED", "Account temporarily locked due to repeated failed attempts");
    }

    const staff = await findStaffByIdentifier(deps.pool, identifier);
    if (!staff || !staff.password_hash) {
      await verifySecret(password, dummyPasswordHash);
      if (staff && !staff.email_verified) {
        throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
      }
      await deps.redis.incr(failKey);
      await deps.redis.expire(failKey, OPS_LOGIN_LOCK_SECONDS);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/username or password");
    }

    const passwordOk = await verifySecret(password, staff.password_hash);
    if (!passwordOk) {
      await deps.redis.incr(failKey);
      await deps.redis.expire(failKey, OPS_LOGIN_LOCK_SECONDS);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/username or password");
    }

    await deps.redis.del(failKey);

    if (staff.status === "suspended") {
      throw new AppError(403, "ACCOUNT_SUSPENDED", "Staff account is suspended");
    }
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
    }
    if (staff.status !== "active") {
      throw new AppError(403, "ONBOARDING_TOTP_REQUIRED", "Complete Google Authenticator TOTP setup first");
    }

    // Linked staff: DO NOT issue ops session yet — require single-use Step 2 MFA challenge (AUTH-130-01)
    if (staff.totp_enabled && staff.totp_secret_enc) {
      const rawChallenge = generateNonSequentialId(32);
      const mfaKey = `ops:mfa:${sha256Hex(rawChallenge)}`;
      await deps.redis.set(
        mfaKey,
        JSON.stringify({ staffId: staff.id, attempts: 0 }),
        "EX",
        OPS_MFA_TTL_SECONDS
      );
      appendSetCookie(reply, formatMfaCookie(mfaCookieName, rawChallenge, OPS_MFA_TTL_SECONDS, isSecure));
      return {
        mfaRequired: true,
        totpEnrolled: true,
        totpReminderRequired: false,
        email: staff.email,
        expiresInSeconds: OPS_MFA_TTL_SECONDS,
      };
    }

    // Unlinked active staff: enter ops console directly with reminder flag
    const issued = await deps.realm.issueStaffSession(req, reply, staff.id, {
      totpVerified: false,
    });
    await deps.pool.query(
      "UPDATE auth_staff.staff_accounts SET presence_status = 'online', last_seen_at = NOW(), updated_at = NOW() WHERE id = $1",
      [staff.id]
    );
    await registerActiveResponder(staff);
    const refreshed = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE id = $1",
      [staff.id]
    );
    return {
      mfaRequired: false,
      totpEnrolled: false,
      totpReminderRequired: true,
      sessionId: issued.sessionId,
      expiresAt: issued.expiresAt.toISOString(),
      staff: formatStaffProfile(refreshed.rows[0]!),
    };
  }

  // Step 1: Email or username + password only (no TOTP required upfront)
  app.post("/api/ops/auth/login/password", async (req, reply) => {
    const body = parseOrThrow(StaffLoginPasswordSchema, req.body, "Invalid request payload", true);
    return handleStep1PasswordLogin(req, reply, (body.identifier ?? body.email)!, body.password);
  });

  // Step 2: Google Authenticator 6-digit TOTP or single-use backup code (atomic GETDEL challenge)
  app.post("/api/ops/auth/login/totp", async (req, reply) => {
    const body = parseOrThrow(StaffLoginTotpSchema, req.body, "Invalid request payload", true);
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:ops:mfa:${ip}`, 25, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many verification attempts");
    }

    const rawChallenge = readCookieValue(req, mfaCookieName);
    if (!rawChallenge) {
      throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "Verification step expired. Please sign in again.");
    }
    const mfaKey = `ops:mfa:${sha256Hex(rawChallenge)}`;
    const rawRecord = await deps.redis.get(mfaKey);
    if (!rawRecord) {
      appendSetCookie(reply, formatMfaCookie(mfaCookieName, "", 0, isSecure));
      throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "Verification step expired. Please sign in again.");
    }
    const record = JSON.parse(rawRecord) as { staffId: string; attempts: number };
    const staffRes = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE id = $1 LIMIT 1",
      [record.staffId]
    );
    const staff = staffRes.rows[0];
    if (!staff || staff.status !== "active" || !staff.totp_enabled || !staff.totp_secret_enc) {
      await deps.redis.del(mfaKey);
      appendSetCookie(reply, formatMfaCookie(mfaCookieName, "", 0, isSecure));
      throw new AppError(401, "INVALID_CREDENTIALS", "Staff account is unavailable");
    }

    try {
      await consumeStaffSecondFactor(deps, staff, body.code);
    } catch (err) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= OPS_MFA_MAX_ATTEMPTS) {
        await deps.redis.del(mfaKey);
        appendSetCookie(reply, formatMfaCookie(mfaCookieName, "", 0, isSecure));
        throw new AppError(429, "MFA_CHALLENGE_LOCKED", "Too many invalid codes. Please sign in again.");
      }
      const ttl = await deps.redis.ttl(mfaKey);
      await deps.redis.set(
        mfaKey,
        JSON.stringify({ staffId: record.staffId, attempts: nextAttempts }),
        "EX",
        Math.max(15, ttl > 0 ? ttl : OPS_MFA_TTL_SECONDS)
      );
      throw err;
    }

    // Atomic single-use challenge consumption (prevents concurrent replay race)
    const consumed = await deps.redis.getdel(mfaKey);
    appendSetCookie(reply, formatMfaCookie(mfaCookieName, "", 0, isSecure));
    if (!consumed) {
      throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "Verification challenge already consumed");
    }

    const issued = await deps.realm.issueStaffSession(req, reply, staff.id, {
      totpVerified: true,
    });
    await registerActiveResponder(staff);
    const refreshed = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE id = $1",
      [staff.id]
    );
    return {
      sessionId: issued.sessionId,
      expiresAt: issued.expiresAt.toISOString(),
      staff: formatStaffProfile(refreshed.rows[0]!),
    };
  });

  // Manual in-app TOTP enrollment start (stages pending secret without activating totp_enabled)
  app.post("/api/ops/auth/totp/setup/start", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowPendingTotp: true,
    });
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Verify email before enabling TOTP");
    }
    if (staff.totp_enabled) {
      throw new AppError(409, "TOTP_ALREADY_ENABLED", "Google Authenticator is already linked");
    }

    const secret = generateTotpSecretBase32();
    const pendingEnc = encryptPii(secret, deps.env.PII_ENCRYPTION_KEY_HEX);
    const backupCodes = generateBackupCodes(8);
    const hashedCodes = await Promise.all(backupCodes.map((c) => hashSecret(c)));

    await deps.pool.query(
      `UPDATE auth_staff.staff_accounts
       SET totp_pending_secret_enc = $2, updated_at = NOW()
       WHERE id = $1 AND totp_enabled = FALSE`,
      [staff.id, pendingEnc]
    );
    await deps.redis.set(
      `ops:totp:pending:${staff.id}`,
      JSON.stringify({ hashedCodes }),
      "EX",
      OPS_TOTP_PENDING_TTL_SECONDS
    );

    const issuer = "Alpha Universal Sneakers";
    return {
      secret,
      manualKey: secret,
      otpauthUri: buildOtpAuthUri(staff.email, secret, issuer),
      issuer,
      account: staff.email,
      backupCodes,
      expiresInSeconds: OPS_TOTP_PENDING_TTL_SECONDS,
    };
  });

  // Manual in-app TOTP enrollment verify (flips totp_enabled = TRUE ONLY after valid 6-digit code)
  app.post("/api/ops/auth/totp/setup/verify", async (req, reply) => {
    const { staff, session } = await deps.realm.requireStaffSession(req, reply, {
      allowPendingTotp: true,
    });
    const rl = await deps.rateLimiter.consume(`rl:ops:totp-setup:${staff.id}`, 10, 60);
    if (!rl.allowed) {
      reply.header("Retry-After", String(rl.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many verification attempts. Please wait a moment.");
    }
    const body = parseOrThrow(TotpSetupVerifySchema, req.body, "Invalid request payload", true);
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Verify email before activating TOTP");
    }
    if (staff.totp_enabled) {
      throw new AppError(409, "TOTP_ALREADY_ENABLED", "Google Authenticator is already linked");
    }
    if (!staff.totp_pending_secret_enc) {
      throw new AppError(422, "TOTP_SETUP_NOT_STARTED", "Start Google Authenticator setup first");
    }

    const secretBase32 = decryptPii(
      staff.totp_pending_secret_enc,
      deps.env.PII_ENCRYPTION_KEY_HEX
    );
    await verifyTotpWithSecret(deps, staff, secretBase32, body.totpCode);

    const pendingRaw = await deps.redis.getdel(`ops:totp:pending:${staff.id}`);
    const pendingCodes = pendingRaw
      ? ((JSON.parse(pendingRaw) as { hashedCodes?: string[] }).hashedCodes ?? [])
      : [];

    const client = await deps.pool.connect();
    let updated: StaffAccountRow;
    try {
      await client.query("BEGIN");
      const upd = await client.query<StaffAccountRow>(
        `UPDATE auth_staff.staff_accounts
         SET totp_secret_enc = totp_pending_secret_enc,
             totp_pending_secret_enc = NULL,
             totp_enabled = TRUE,
             totp_enrolled_at = NOW(),
             status = 'active',
             presence_status = 'online',
             last_seen_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [staff.id]
      );
      updated = upd.rows[0]!;
      if (pendingCodes.length > 0) {
        await client.query(
          "UPDATE auth_staff.totp_backup_codes SET used_at = NOW() WHERE staff_id = $1 AND used_at IS NULL",
          [staff.id]
        );
        for (const codeHash of pendingCodes) {
          await client.query(
            `INSERT INTO auth_staff.totp_backup_codes (id, staff_id, code_hash)
             VALUES ($1,$2,$3)`,
            [`bkp_${generateNonSequentialId(18)}`, staff.id, codeHash]
          );
        }
      }
      await client.query(
        "UPDATE auth_staff.staff_sessions SET totp_verified = TRUE, last_activity_at = NOW() WHERE id = $1",
        [session.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "ACCOUNT_TOTP_ENABLED",
        targetType: "staff_account",
        targetId: staff.id,
        beforeJson: { totpEnabled: false },
        afterJson: { totpEnabled: true },
        ipSummary: summarizeIp(req.ip),
        reason: "Manual Google Authenticator enrollment verified",
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return {
      totpEnabled: true,
      totpEnrolled: true,
      totpReminderRequired: false,
      status: updated.status,
      staff: formatStaffProfile(updated),
    };
  });

  app.post("/api/ops/auth/login", async (req, reply) => {
    const body = parseOrThrow(StaffLoginSchema, req.body, "Invalid request payload", true);
    const identifier = (body.identifier ?? body.email)!;

    // When no second factor code is supplied, delegate to Step 1 (never bypasses TOTP for linked staff!)
    if (!body.code) {
      return handleStep1PasswordLogin(req, reply, identifier, body.password);
    }

    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:ops:login:${ip}`, 25, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many staff login attempts");
    }

    const staff = await findStaffByIdentifier(deps.pool, identifier);
    if (!staff || !staff.password_hash) {
      await verifySecret(body.password, dummyPasswordHash);
      if (staff && !staff.email_verified) {
        throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
      }
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/username or password");
    }

    const passwordOk = await verifySecret(body.password, staff.password_hash);
    if (!passwordOk) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/username or password");
    }

    if (staff.status === "suspended") {
      throw new AppError(403, "ACCOUNT_SUSPENDED", "Staff account is suspended");
    }
    if (!staff.email_verified) {
      throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
    }
    if (!staff.totp_enabled || !staff.totp_secret_enc || staff.status !== "active") {
      throw new AppError(403, "ONBOARDING_TOTP_REQUIRED", "Complete Google Authenticator TOTP setup first");
    }

    await consumeStaffSecondFactor(deps, staff, body.code);

    const issued = await deps.realm.issueStaffSession(req, reply, staff.id, {
      totpVerified: true,
    });
    await registerActiveResponder(staff);
    const refreshed = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE id = $1",
      [staff.id]
    );

    return {
      sessionId: issued.sessionId,
      expiresAt: issued.expiresAt.toISOString(),
      staff: formatStaffProfile(refreshed.rows[0]!),
    };
  });

  app.get("/api/ops/auth/me", async (req, reply) => {
    const { staff, session } = await deps.realm.requireStaffSession(req, reply);
    return {
      sessionId: session.id,
      staff: formatStaffProfile(staff),
    };
  });

  app.post("/api/ops/auth/heartbeat", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const body = parseOrThrow(HeartbeatSchema, req.body ?? {}, "Invalid request payload", true);

    const upd = await deps.pool.query<StaffAccountRow>(
      `UPDATE auth_staff.staff_accounts
       SET presence_status = $2,
           last_seen_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [staff.id, body.status]
    );
    const row = upd.rows[0]!;
    if (row.role === "ordinary_admin" || row.role === "admin_manager") {
      if (row.presence_status === "online") {
        await deps.redis
          .hset(
            ACTIVE_RESPONDERS_REDIS_KEY,
            row.id,
            JSON.stringify({
              displayName: row.full_name,
              roleLabel: row.role === "admin_manager" ? "Manager" : "Staff",
            })
          )
          .catch(() => undefined);
      } else {
        await deps.redis.hdel(ACTIVE_RESPONDERS_REDIS_KEY, row.id).catch(() => undefined);
      }
    }
    return {
      status: "ok",
      presenceStatus: row.presence_status,
      lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
      lastSeenWib: row.last_seen_at ? formatDateWib(row.last_seen_at, true) : null,
      idleTimeoutMinutes: ROLE_IDLE_TIMEOUT_MINUTES[row.role],
    };
  });

  // Self-service password change email OTP (available to all authenticated staff for OWN account only)
  app.post("/api/ops/account/password-code", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    parseOrThrow(PasswordCodeRequestSchema, req.body ?? {});

    const limit = await deps.rateLimiter.consume(`rl:ops:pwcode:${staff.id}`, 5, 300);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Please wait before requesting another verification code");
    }

    const issued = await issueStaffVerificationCode({
      pool: deps.pool,
      env: deps.env,
      notifications: deps.notifications,
      email: staff.email,
      purpose: "password_change",
      staffId: staff.id,
      recipientName: staff.full_name,
    });

    return { sent: true, expiresInMinutes: issued.expiresInMinutes };
  });

  app.post("/api/ops/account/change-password", async (req, reply) => {
    const { staff, session } = await deps.realm.requireStaffSession(req, reply);
    const body = parseOrThrow(ChangePasswordSchema, req.body, "Invalid password change request", true);

    if (!staff.password_hash) {
      throw new AppError(422, "PASSWORD_NOT_SET", "Initial password is not configured for this account");
    }
    const currentOk = await verifySecret(body.currentPassword, staff.password_hash);
    if (!currentOk) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Current password is incorrect");
    }

    const newHash = await hashSecret(body.newPassword);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await consumeStaffVerificationCode({
        db: client,
        env: deps.env,
        email: staff.email,
        purpose: "password_change",
        code: body.verificationCode,
        staffId: staff.id,
      });

      await client.query(
        `UPDATE auth_staff.staff_accounts
         SET password_hash = $2, updated_at = NOW()
         WHERE id = $1`,
        [staff.id, newHash]
      );

      // Revoke other active sessions while keeping the current session alive for immediate feedback
      await client.query(
        `UPDATE auth_staff.staff_sessions
         SET revoked_at = NOW(), revoked_reason = 'password_changed'
         WHERE staff_id = $1 AND id <> $2 AND revoked_at IS NULL`,
        [staff.id, session.id]
      );

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "STAFF_PASSWORD_CHANGED",
        targetType: "staff_account",
        targetId: staff.id,
        beforeJson: { passwordChanged: false },
        afterJson: { passwordChanged: true, method: "email_otp" },
        ipSummary: summarizeIp(req.ip),
      });

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return { changed: true };
  });

  app.post("/api/ops/auth/logout", async (req, reply) => {
    const baSession = await deps.realm.auth.api.getSession({
      headers: deps.realm.headersFromFastify(req),
    });
    if (baSession?.session?.token && baSession.user?.id) {
      await deps.pool.query(
        `UPDATE auth_staff.staff_sessions
         SET revoked_at = NOW(), revoked_reason = 'logout'
         WHERE token_hash = $1 AND revoked_at IS NULL`,
        [sha256Hex(baSession.session.token)]
      );
      const activeCount = await deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM auth_staff.staff_sessions
         WHERE staff_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
        [baSession.user.id]
      );
      if ((activeCount.rows[0]?.count ?? 0) === 0) {
        await deps.pool.query(
          "UPDATE auth_staff.staff_accounts SET presence_status = 'offline', updated_at = NOW() WHERE id = $1",
          [baSession.user.id]
        );
        await deps.redis.hdel(ACTIVE_RESPONDERS_REDIS_KEY, baSession.user.id).catch(() => undefined);
      }
    }
    deps.realm.clearStaffCookie(reply);
    return { loggedOut: true };
  });

  app.get("/api/ops/staff/online", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const onlineOnly = (req.query as { onlineOnly?: string } | undefined)?.onlineOnly === "true";

    const res = await deps.pool.query<{
      id: string;
      full_name: string;
      email: string;
      role: StaffAccountRow["role"];
      status: StaffAccountRow["status"];
      presence_status: StaffAccountRow["presence_status"];
      last_seen_at: Date | null;
      active_chats_count: number;
    }>(
      `SELECT
         sa.id,
         sa.full_name,
         sa.email,
         sa.role,
         sa.status,
         sa.presence_status,
         sa.last_seen_at,
         COUNT(ct.id) FILTER (WHERE ct.status <> 'resolved')::int AS active_chats_count
       FROM auth_staff.staff_accounts sa
       LEFT JOIN commerce.chat_threads ct ON ct.assigned_staff_id = sa.id
       WHERE sa.status = 'active'
       GROUP BY sa.id
       ORDER BY sa.last_seen_at DESC NULLS LAST, sa.id ASC`
    );

    const nowMs = Date.now();
    const mapped = res.rows.map((r) => {
      const lastSeenMs = r.last_seen_at ? new Date(r.last_seen_at).getTime() : 0;
      const within90s = lastSeenMs > 0 && nowMs - lastSeenMs <= 90_000;
      // Heartbeat TTL: only staff actively heartbeating within 90s stay 'online' (BUG-170-01)
      const liveStatus = within90s && r.presence_status === "online"
        ? "online"
        : r.presence_status === "idle" && within90s
          ? "idle"
          : "offline";
      return {
        id: r.id,
        displayName: r.full_name,
        email: r.email,
        role: r.role,
        presenceStatus: liveStatus,
        lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
        lastSeenWib: r.last_seen_at ? formatDateWib(r.last_seen_at, true) : "Never",
        activeChatsCount: r.active_chats_count,
      };
    });

    return {
      staff: onlineOnly ? mapped.filter((s) => s.presenceStatus === "online") : mapped,
    };
  });
}
