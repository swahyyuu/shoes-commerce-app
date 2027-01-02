import { randomInt } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { CustomerPinSchema, OtpCodeSchema } from "@aus/shared/contracts";
import {
  AppError,
  decryptPii,
  emitCustomerNotification,
  generateNonSequentialId,
  hashSecret,
  parseOrThrow,
  RealtimeChannels,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IRateLimitStoreAdapter,
  type IRealtimeBrokerAdapter,
} from "../common/index.js";
import type { CustomerUserRow } from "./auth-realm.js";

export const PIN_RESET_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PIN_RESET_RESEND_COOLDOWN_SECONDS = 60;
export const PIN_RESET_MAX_PER_HOUR = 10;
export const PIN_RESET_MAX_FAILED_ATTEMPTS = 5;
export const PIN_RESET_LOCKOUT_SECONDS = 15 * 60; // 15 minutes

// Untouched currentPassword: never trimmed or mutated.
export const CustomerPinResetRequestSchema = z.object({
  currentPassword: z
    .string()
    .min(1, "Current password is required")
    .max(128, "Current password is too long"),
});

export const CustomerPinResetConfirmSchema = z
  .object({
    challengeId: z.string().min(16).max(64).optional(),
    otp: OtpCodeSchema,
    newPin: CustomerPinSchema,
    confirmPin: z.string().regex(/^\d{6}$/, "Confirm PIN must be exactly 6 digits"),
  })
  .refine((d) => d.newPin === d.confirmPin, {
    path: ["confirmPin"],
    message: "New PIN and confirm PIN do not match",
  });

export interface PinResetTokenRow {
  id: string;
  user_id: string;
  otp_hash: string;
  expires_at: Date;
  used_at: Date | null;
  invalidated_at: Date | null;
  created_at: Date;
}

export interface PinResetLockoutRow {
  user_id: string;
  failed_attempts: number;
  locked_until: Date | null;
}

export interface CustomerPinResetDeps {
  env: AppEnv;
  pool: Pool;
  notifications: INotificationDeliveryAdapter;
  rateLimiter: IRateLimitStoreAdapter;
  realtimeBroker: IRealtimeBrokerAdapter;
}

const DUMMY_PASSWORD_HASH_PROMISE = hashSecret("Dummy!ResetPinAntiEnum2026"); // gitleaks:allow

function generateSixDigitOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function throwLockedError(lockedUntil: Date): never {
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((lockedUntil.getTime() - Date.now()) / 1000)
  );
  throw new AppError(
    429,
    "PIN_RESET_LOCKED",
    `Too many failed verification attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
    {
      retryAfterSeconds,
      lockedUntil: lockedUntil.toISOString(),
    }
  );
}

async function assertNotLocked(pool: Pool, userId: string): Promise<void> {
  const res = await pool.query<PinResetLockoutRow>(
    "SELECT user_id, failed_attempts, locked_until FROM auth_customer.pin_reset_lockouts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  const row = res.rows[0];
  if (row?.locked_until && row.locked_until.getTime() > Date.now()) {
    throwLockedError(row.locked_until);
  }
}

async function recordFailedAttempt(
  pool: Pool,
  userId: string
): Promise<{ failedAttempts: number; lockedUntil: Date | null }> {
  const res = await pool.query<{ failed_attempts: number; locked_until: Date | null }>(
    `INSERT INTO auth_customer.pin_reset_lockouts (user_id, failed_attempts, locked_until, updated_at)
     VALUES ($1, 1, NULL, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       failed_attempts = CASE
         WHEN auth_customer.pin_reset_lockouts.locked_until IS NOT NULL
           AND auth_customer.pin_reset_lockouts.locked_until <= NOW() THEN 1
         ELSE auth_customer.pin_reset_lockouts.failed_attempts + 1
       END,
       locked_until = CASE
         WHEN (
           CASE
             WHEN auth_customer.pin_reset_lockouts.locked_until IS NOT NULL
               AND auth_customer.pin_reset_lockouts.locked_until <= NOW() THEN 1
             ELSE auth_customer.pin_reset_lockouts.failed_attempts + 1
           END
         ) >= $2 THEN NOW() + INTERVAL '15 minutes'
         ELSE NULL
       END,
       updated_at = NOW()
     RETURNING failed_attempts, locked_until`,
    [userId, PIN_RESET_MAX_FAILED_ATTEMPTS]
  );
  const row = res.rows[0]!;
  return { failedAttempts: row.failed_attempts, lockedUntil: row.locked_until };
}

export async function requestCustomerPinReset(
  deps: CustomerPinResetDeps,
  user: CustomerUserRow,
  rawBody: unknown
): Promise<{
  sent: true;
  challengeId: string;
  emailMasked: string;
  expiresAt: string;
  cooldownSeconds: number;
}> {
  const body = parseOrThrow(
    CustomerPinResetRequestSchema,
    rawBody,
    "Invalid PIN reset request",
    true
  );

  await assertNotLocked(deps.pool, user.id);

  if (!user.password_hash) {
    await verifySecret(body.currentPassword, await DUMMY_PASSWORD_HASH_PROMISE);
    throw new AppError(
      403,
      "PASSWORD_NOT_CONFIGURED",
      "Your account does not have a password configured for PIN reset."
    );
  }

  const validPassword = await verifySecret(body.currentPassword, user.password_hash);
  if (!validPassword) {
    const failure = await recordFailedAttempt(deps.pool, user.id);
    if (failure.lockedUntil) {
      throwLockedError(failure.lockedUntil);
    }
    throw new AppError(401, "INVALID_PASSWORD", "Current password is incorrect.", {
      attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts),
    });
  }

  const cooldown = await deps.rateLimiter.consume(
    `rl:pin-reset:cd:${user.id}`,
    1,
    PIN_RESET_RESEND_COOLDOWN_SECONDS
  );
  if (!cooldown.allowed) {
    throw new AppError(
      429,
      "OTP_COOLDOWN",
      `Please wait ${cooldown.retryAfterSeconds}s before requesting another verification code.`,
      { retryAfterSeconds: cooldown.retryAfterSeconds }
    );
  }

  const hourly = await deps.rateLimiter.consume(
    `rl:pin-reset:hr:${user.id}`,
    PIN_RESET_MAX_PER_HOUR,
    3600
  );
  if (!hourly.allowed) {
    throw new AppError(
      429,
      "OTP_RATE_LIMIT",
      "Hourly verification code limit reached. Please try again later.",
      { retryAfterSeconds: hourly.retryAfterSeconds }
    );
  }

  const challengeId = `prt_${generateNonSequentialId(16)}`;
  const code = generateSixDigitOtp();
  const otpHash = await hashSecret(code);
  const expiresAt = new Date(Date.now() + PIN_RESET_OTP_TTL_MS);

  const client = await deps.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE auth_customer.pin_reset_tokens
       SET invalidated_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
      [user.id]
    );
    await client.query(
      `INSERT INTO auth_customer.pin_reset_tokens (
         id, user_id, otp_hash, expires_at
       ) VALUES ($1, $2, $3, $4)`,
      [challengeId, user.id, otpHash, expiresAt.toISOString()]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const recipientEmail = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
  await deps.notifications.sendEmail({
    to: recipientEmail,
    subject: "Alpha Universal Sneakers — Reset PIN Verification Code",
    text: [
      `Your Alpha Universal Sneakers PIN reset verification code is: ${code}`,
      `This single-use code expires in 10 minutes (${expiresAt.toISOString()}).`,
      "If you did not request a PIN reset, change your password immediately.",
    ].join("\n"),
  });

  return {
    sent: true,
    challengeId,
    emailMasked: user.email_masked,
    expiresAt: expiresAt.toISOString(),
    cooldownSeconds: PIN_RESET_RESEND_COOLDOWN_SECONDS,
  };
}

async function resolveTargetTokenForConfirm(
  pool: Pool,
  userId: string,
  otp: string,
  challengeId?: string
): Promise<PinResetTokenRow> {
  if (challengeId) {
    const res = await pool.query<PinResetTokenRow>(
      `SELECT id, user_id, otp_hash, expires_at, used_at, invalidated_at, created_at
       FROM auth_customer.pin_reset_tokens
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [challengeId, userId]
    );
    const row = res.rows[0];
    if (!row) {
      const failure = await recordFailedAttempt(pool, userId);
      if (failure.lockedUntil) throwLockedError(failure.lockedUntil);
      throw new AppError(422, "OTP_INVALID_CHALLENGE", "Verification challenge not found.", {
        attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts),
      });
    }
    if (row.used_at || row.invalidated_at) {
      throw new AppError(
        409,
        "OTP_ALREADY_USED",
        "This verification code has already been used or superseded. Request a new code."
      );
    }
    if (row.expires_at.getTime() <= Date.now()) {
      throw new AppError(
        410,
        "OTP_EXPIRED",
        "This verification code has expired. Request a new code."
      );
    }
    const matched = await verifySecret(otp, row.otp_hash);
    if (!matched) {
      const failure = await recordFailedAttempt(pool, userId);
      if (failure.lockedUntil) throwLockedError(failure.lockedUntil);
      throw new AppError(401, "OTP_MISMATCH", "Invalid 6-digit verification code.", {
        attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts),
      });
    }
    return row;
  }

  // No challengeId provided: inspect recent tokens strictly scoped to this customer.
  const recentRes = await pool.query<PinResetTokenRow>(
    `SELECT id, user_id, otp_hash, expires_at, used_at, invalidated_at, created_at
     FROM auth_customer.pin_reset_tokens
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 5`,
    [userId]
  );
  const recent = recentRes.rows;
  if (recent.length === 0) {
    const failure = await recordFailedAttempt(pool, userId);
    if (failure.lockedUntil) throwLockedError(failure.lockedUntil);
    throw new AppError(
      422,
      "OTP_INVALID_CHALLENGE",
      "No active PIN reset request found. Request a verification code first.",
      { attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts) }
    );
  }

  const activePending = recent.find((r) => !r.used_at && !r.invalidated_at);
  if (activePending) {
    if (activePending.expires_at.getTime() <= Date.now()) {
      throw new AppError(
        410,
        "OTP_EXPIRED",
        "This verification code has expired. Request a new code."
      );
    }
    const matched = await verifySecret(otp, activePending.otp_hash);
    if (matched) {
      return activePending;
    }
    const failure = await recordFailedAttempt(pool, userId);
    if (failure.lockedUntil) throwLockedError(failure.lockedUntil);
    throw new AppError(401, "OTP_MISMATCH", "Invalid 6-digit verification code.", {
      attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts),
    });
  }

  // No active pending token: check if the submitted OTP replays an already-used token.
  const usedTokens = recent.filter((r) => r.used_at !== null);
  for (const usedRow of usedTokens) {
    if (await verifySecret(otp, usedRow.otp_hash)) {
      throw new AppError(
        409,
        "OTP_ALREADY_USED",
        "This verification code has already been used. Request a new code."
      );
    }
  }

  const failure = await recordFailedAttempt(pool, userId);
  if (failure.lockedUntil) throwLockedError(failure.lockedUntil);
  throw new AppError(
    422,
    "OTP_INVALID_CHALLENGE",
    "No active verification code found. Request a new code.",
    { attemptsRemaining: Math.max(0, PIN_RESET_MAX_FAILED_ATTEMPTS - failure.failedAttempts) }
  );
}

async function consumeAndCommitPinReset(
  client: PoolClient,
  deps: CustomerPinResetDeps,
  params: {
    userId: string;
    tokenId: string;
    newPinHash: string;
    ipSummary: string;
  }
): Promise<{ auditId: string; notificationId: string }> {
  await client.query("BEGIN");
  try {
    // Atomic single-use lock: guarantees concurrent double-submit cannot both succeed.
    const consumed = await client.query<{ id: string }>(
      `UPDATE auth_customer.pin_reset_tokens
       SET used_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND used_at IS NULL
         AND invalidated_at IS NULL
         AND expires_at > NOW()
       RETURNING id`,
      [params.tokenId, params.userId]
    );

    if ((consumed.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
      const check = await client.query<{
        used_at: Date | null;
        invalidated_at: Date | null;
        expires_at: Date;
      }>(
        "SELECT used_at, invalidated_at, expires_at FROM auth_customer.pin_reset_tokens WHERE id = $1 AND user_id = $2 LIMIT 1",
        [params.tokenId, params.userId]
      );
      const row = check.rows[0];
      if (row && (row.used_at || row.invalidated_at)) {
        throw new AppError(
          409,
          "OTP_ALREADY_USED",
          "This verification code has already been used. Request a new code."
        );
      }
      throw new AppError(
        410,
        "OTP_EXPIRED",
        "This verification code has expired. Request a new code."
      );
    }

    const invalidated = await client.query(
      `UPDATE auth_customer.pin_reset_tokens
       SET invalidated_at = NOW()
       WHERE user_id = $1 AND id <> $2 AND used_at IS NULL AND invalidated_at IS NULL`,
      [params.userId, params.tokenId]
    );

    await client.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1, $2, 0, NULL, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         pin_hash = EXCLUDED.pin_hash,
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = NOW()`,
      [params.userId, params.newPinHash]
    );

    await client.query(
      "UPDATE auth_customer.users SET pin_setup_required = FALSE, updated_at = NOW() WHERE id = $1",
      [params.userId]
    );

    await client.query(
      `INSERT INTO auth_customer.pin_reset_lockouts (user_id, failed_attempts, locked_until, updated_at)
       VALUES ($1, 0, NULL, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = NOW()`,
      [params.userId]
    );

    const auditId = `aud_${generateNonSequentialId(18)}`;
    await client.query(
      `INSERT INTO ops.audit_logs (
         id, occurred_at, actor_id, actor_role, event_type, target_type, target_id,
         before_json, after_json, ip_summary, reason
       ) VALUES ($1, NOW(), $2, 'system', 'CUSTOMER_PIN_RESET', 'customer_account', $2, NULL, $3::jsonb, $4, $5)`,
      [
        auditId,
        params.userId,
        JSON.stringify({
          method: "password_and_email_otp",
          pinUpdated: true,
          invalidatedPendingOtps: invalidated.rowCount ?? 0,
        }),
        params.ipSummary,
        "Authenticated customer PIN reset via password and Email OTP",
      ]
    );

    const notification = await emitCustomerNotification(client, {
      customerId: params.userId,
      category: "account_security",
      title: "Security PIN Reset",
      body: "Your 6-digit security PIN was successfully reset after password and email OTP verification.",
      deepLinkPath: "/settings/privacy",
      entityRef: auditId,
    });

    await client.query("COMMIT");

    await deps.realtimeBroker
      .publish(RealtimeChannels.customerNotifications(params.userId), {
        type: "notification",
        payload: {
          id: notification.id,
          category: notification.category,
          title: notification.title,
          body: notification.body,
          deepLinkPath: notification.deepLinkPath,
          entityRef: notification.entityRef,
        },
        occurredAt: notification.createdAt,
      })
      .catch(() => undefined);

    return { auditId, notificationId: notification.id };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

export async function confirmCustomerPinReset(
  deps: CustomerPinResetDeps,
  user: CustomerUserRow,
  rawBody: unknown,
  ipSummary: string
): Promise<{
  pinReset: true;
  auditId: string;
  notificationId: string;
}> {
  const body = parseOrThrow(
    CustomerPinResetConfirmSchema,
    rawBody,
    "Invalid PIN reset confirmation payload",
    true
  );

  await assertNotLocked(deps.pool, user.id);

  const token = await resolveTargetTokenForConfirm(
    deps.pool,
    user.id,
    body.otp,
    body.challengeId
  );

  // Hash new PIN outside the transaction so Argon2id does not hold Postgres row locks.
  const newPinHash = await hashSecret(body.newPin);

  const client = await deps.pool.connect();
  try {
    const result = await consumeAndCommitPinReset(client, deps, {
      userId: user.id,
      tokenId: token.id,
      newPinHash,
      ipSummary,
    });
    return {
      pinReset: true,
      auditId: result.auditId,
      notificationId: result.notificationId,
    };
  } finally {
    client.release();
  }
}
