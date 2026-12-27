import { randomInt } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  AppError,
  computeBlindIndex,
  generateNonSequentialId,
  hashSecret,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
} from "../common/index.js";

export type StaffOtpPurpose = "staff_create" | "password_change";

const STAFF_OTP_TTL_MINUTES = 10;
const STAFF_OTP_MAX_ATTEMPTS = 5;

export async function issueStaffVerificationCode(input: {
  pool: Pool;
  env: Pick<AppEnv, "PII_HMAC_KEY_HEX">;
  notifications: INotificationDeliveryAdapter;
  email: string;
  purpose: StaffOtpPurpose;
  staffId?: string | null;
  recipientName?: string;
}): Promise<{ expiresInMinutes: number }> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const emailHmac = computeBlindIndex(normalizedEmail, input.env.PII_HMAC_KEY_HEX);
  const code = String(randomInt(100_000, 1_000_000));
  const codeHash = await hashSecret(code);
  const id = `svo_${generateNonSequentialId(18)}`;

  await input.pool.query(
    `UPDATE ops.staff_verification_codes
     SET consumed_at = NOW()
     WHERE email_hmac = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [emailHmac, input.purpose]
  );

  await input.pool.query(
    `INSERT INTO ops.staff_verification_codes (
       id, staff_id, email_hmac, code_hash, purpose, attempts, expires_at
     ) VALUES ($1,$2,$3,$4,$5,0,NOW() + make_interval(mins => $6::int))`,
    [id, input.staffId ?? null, emailHmac, codeHash, input.purpose, STAFF_OTP_TTL_MINUTES]
  );

  const label =
    input.purpose === "staff_create"
      ? "Staff Account Verification"
      : "Staff Password Change Verification";

  await input.notifications.sendEmail({
    to: normalizedEmail,
    subject: `Alpha Operations — ${label} Code`,
    text: [
      `Hello${input.recipientName ? ` ${input.recipientName}` : ""},`,
      "",
      `Your 6-digit verification code for ${label.toLowerCase()} is: ${code}`,
      `This code expires in ${STAFF_OTP_TTL_MINUTES} minutes and allows up to ${STAFF_OTP_MAX_ATTEMPTS} attempts.`,
      "If you did not request this code, contact your Developer administrator immediately.",
    ].join("\n"),
  });

  return { expiresInMinutes: STAFF_OTP_TTL_MINUTES };
}

export async function consumeStaffVerificationCode(input: {
  db: Pool | PoolClient;
  env: Pick<AppEnv, "PII_HMAC_KEY_HEX">;
  email: string;
  purpose: StaffOtpPurpose;
  code: string;
  staffId?: string | null;
}): Promise<void> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const cleanCode = input.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "A valid 6-digit email verification code is required"
    );
  }

  const emailHmac = computeBlindIndex(normalizedEmail, input.env.PII_HMAC_KEY_HEX);
  const res = await input.db.query<{
    id: string;
    code_hash: string;
    attempts: number;
    expires_at: Date;
    staff_id: string | null;
  }>(
    `SELECT id, code_hash, attempts, expires_at, staff_id
     FROM ops.staff_verification_codes
     WHERE email_hmac = $1
       AND purpose = $2
       AND consumed_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [emailHmac, input.purpose]
  );

  const row = res.rows[0];
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "Email verification code is missing or expired"
    );
  }
  if (input.staffId && row.staff_id && row.staff_id !== input.staffId) {
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "Email verification code does not match this account"
    );
  }
  if (row.attempts >= STAFF_OTP_MAX_ATTEMPTS) {
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "Maximum verification attempts exceeded. Request a new code."
    );
  }

  const matched = await verifySecret(cleanCode, row.code_hash);
  if (!matched) {
    await input.db.query(
      `UPDATE ops.staff_verification_codes
       SET attempts = attempts + 1,
           consumed_at = CASE WHEN attempts + 1 >= $2 THEN NOW() ELSE consumed_at END
       WHERE id = $1`,
      [row.id, STAFF_OTP_MAX_ATTEMPTS]
    );
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "Invalid email verification code"
    );
  }

  const consumeRes = await input.db.query(
    `UPDATE ops.staff_verification_codes
     SET consumed_at = NOW()
     WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW()`,
    [row.id]
  );
  if ((consumeRes.rowCount ?? 0) === 0) {
    throw new AppError(
      422,
      "INVALID_OR_EXPIRED_VERIFICATION_CODE",
      "Email verification code was already used"
    );
  }
}
