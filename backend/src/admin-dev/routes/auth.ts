import type { FastifyInstance } from "fastify";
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
  sha256Hex,
  summarizeIp,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import {
  ROLE_IDLE_TIMEOUT_MINUTES,
  type StaffAccountRow,
  type StaffAuthRealm,
} from "../auth-realm.js";
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateTotpSecretBase32,
  TOTP_PERIOD_SECONDS,
  verifyTotpWindow,
} from "../totp.js";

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

const StaffLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
  code: z.string().trim().min(6).max(16),
});

const HeartbeatSchema = z
  .object({
    status: z.enum(["online", "idle"]).default("online"),
  })
  .default({ status: "online" });

function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid request payload",
      {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      }
    );
  }
  return parsed.data;
}

function formatStaffProfile(staff: StaffAccountRow) {
  return {
    id: staff.id,
    fullName: staff.full_name,
    email: staff.email,
    role: staff.role,
    status: staff.status,
    emailVerified: staff.email_verified,
    totpEnabled: staff.totp_enabled,
    themePreference: staff.theme_preference,
    presenceStatus: staff.presence_status,
    idleTimeoutMinutes: ROLE_IDLE_TIMEOUT_MINUTES[staff.role],
    lastSeenAt: staff.last_seen_at ? new Date(staff.last_seen_at).toISOString() : null,
    lastSeenWib: staff.last_seen_at ? formatDateWib(staff.last_seen_at, true) : null,
  };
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
  const matchedStep = verifyTotpWindow(secretBase32, code);
  if (matchedStep === null) {
    throw new AppError(401, "INVALID_TOTP", "Invalid Google Authenticator TOTP code");
  }

  // 30s TOTP replay protection stored in Redis 7 (and mirrored to last_totp_step)
  const codeReplayKey = `totp:replay:${staff.id}:${code}`;
  const stepReplayKey = `totp:step:${staff.id}:${matchedStep}`;

  const acquiredCode = await deps.redis.set(
    codeReplayKey,
    String(matchedStep),
    "EX",
    TOTP_PERIOD_SECONDS,
    "NX"
  );
  if (acquiredCode !== "OK") {
    throw new AppError(
      409,
      "REPLAYED_TOTP",
      "TOTP code was already used within the active 30-second window"
    );
  }

  const acquiredStep = await deps.redis.set(
    stepReplayKey,
    code,
    "EX",
    TOTP_PERIOD_SECONDS,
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
    throw new AppError(
      409,
      "REPLAYED_TOTP",
      "TOTP step was already consumed"
    );
  }

  await deps.pool.query(
    "UPDATE auth_staff.staff_accounts SET last_totp_step = $2, updated_at = NOW() WHERE id = $1",
    [staff.id, matchedStep]
  );

  return matchedStep;
}

export async function registerStaffAuthRoutes(
  app: FastifyInstance,
  deps: StaffAuthRoutesDeps
): Promise<void> {
  const dummyPasswordHash = await hashSecret("DummyStaff!FallbackPass2026"); // gitleaks:allow

  app.post("/api/ops/auth/onboarding/send-verification", async (req, reply) => {
    const body = parseOrThrow(SendVerificationSchema, req.body);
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
      const verifyUrl = `${baseOrigin}/admin/verify-email?token=${encodeURIComponent(rawToken)}`;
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
    const body = parseOrThrow(VerifyEmailSchema, req.body);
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
    const body = parseOrThrow(TotpSetupConfirmSchema, req.body);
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

  app.post("/api/ops/auth/login", async (req, reply) => {
    const body = parseOrThrow(StaffLoginSchema, req.body);
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:ops:login:${ip}`, 25, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many staff login attempts");
    }

    const staffRes = await deps.pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [body.email]
    );
    const staff = staffRes.rows[0];
    if (!staff || !staff.password_hash) {
      await verifySecret(body.password, dummyPasswordHash);
      if (staff && !staff.email_verified) {
        throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
      }
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const passwordOk = await verifySecret(body.password, staff.password_hash);
    if (!passwordOk) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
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

    const cleanCode = body.code.trim().toUpperCase();
    if (/^\d{6}$/.test(cleanCode)) {
      await verifyAndConsumeStaffTotp(deps, staff, cleanCode);
    } else if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(cleanCode)) {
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
    } else {
      throw new AppError(
        422,
        "INVALID_SECOND_FACTOR_FORMAT",
        "Provide a 6-digit TOTP code or single-use backup code (XXXX-XXXX)"
      );
    }

    const issued = await deps.realm.issueStaffSession(req, reply, staff.id, {
      totpVerified: true,
    });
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
    const body = parseOrThrow(HeartbeatSchema, req.body ?? {});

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
       ORDER BY
         CASE sa.presence_status WHEN 'online' THEN 0 WHEN 'idle' THEN 1 ELSE 2 END,
         sa.last_seen_at DESC NULLS LAST`
    );

    const nowMs = Date.now();
    return {
      staff: res.rows.map((r) => {
        const lastSeenMs = r.last_seen_at ? new Date(r.last_seen_at).getTime() : 0;
        const within90s = lastSeenMs > 0 && nowMs - lastSeenMs <= 90_000;
        const liveStatus =
          r.presence_status === "offline"
            ? "offline"
            : within90s
              ? "online"
              : r.presence_status;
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
      }),
    };
  });
}
