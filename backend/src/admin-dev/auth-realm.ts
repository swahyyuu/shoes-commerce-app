import type { FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { betterAuth } from "better-auth";
import { createAdapterFactory, type CleanedWhere } from "better-auth/adapters";
import { makeSignature } from "better-auth/crypto";
import type { StaffRole, ThemePreference } from "@aus/shared/contracts/common";
import {
  AppError,
  generateNonSequentialId,
  getAllowedOpsOrigins,
  hashSecret,
  sha256Hex,
  summarizeIp,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
} from "../common/index.js";
import { appendAuditLog } from "./audit.js";

export const STAFF_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours max wall-clock session lifetime
export const STAFF_COOKIE_PREFIX = "aus_staff";
export const STAFF_SESSION_COOKIE_BASE = `${STAFF_COOKIE_PREFIX}.session_token`;

export const ROLE_IDLE_TIMEOUT_MINUTES: Record<StaffRole, 15 | 30> = {
  ordinary_admin: 30,
  admin_manager: 30,
  developer: 15,
};

export interface StaffAccountRow {
  id: string;
  full_name: string;
  username: string | null;
  email: string;
  password_hash: string | null;
  role: StaffRole;
  status: "pending_verification" | "active" | "suspended";
  email_verified: boolean;
  totp_secret_enc: string | null;
  totp_pending_secret_enc: string | null;
  totp_enabled: boolean;
  totp_enrolled_at: Date | null;
  last_totp_step: string | number | null;
  theme_preference: ThemePreference;
  presence_status: "online" | "idle" | "offline";
  last_seen_at: Date | null;
  created_by_staff_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface StaffSessionRow {
  id: string;
  staff_id: string;
  token_hash: string;
  totp_verified: boolean;
  last_activity_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  revoked_reason: string | null;
  ip_summary: string;
  created_at: Date;
}

function getWhereValue(where: CleanedWhere[] | undefined, field: string): unknown {
  return where?.find((w) => w.field === field)?.value;
}

function mapStaffRow(row: StaffAccountRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.full_name,
    email: row.email,
    emailVerified: row.email_verified,
    image: null,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function mapStaffSessionRow(row: StaffSessionRow, rawToken?: string): Record<string, unknown> {
  return {
    id: row.id,
    userId: row.staff_id,
    token: rawToken ?? row.token_hash,
    expiresAt: new Date(row.expires_at),
    ipAddress: row.ip_summary,
    userAgent: "Staff Portal",
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.last_activity_at),
  };
}

export function createStaffAuthRealm(
  env: AppEnv,
  pool: Pool,
  redis: Redis,
  notifications: INotificationDeliveryAdapter
) {
  const allowedOrigins = getAllowedOpsOrigins(env);
  const baseOrigin = allowedOrigins[0]!;
  const cookiePrefix = STAFF_COOKIE_PREFIX;
  const sessionCookieName =
    env.NODE_ENV === "production"
      ? `__Secure-${STAFF_SESSION_COOKIE_BASE}`
      : STAFF_SESSION_COOKIE_BASE;

  const verifKeyById = (id: string) => `ba:staff:verif:id:${id}`;
  const verifKeyByIdent = (ident: string) => `ba:staff:verif:ident:${sha256Hex(ident)}`;

  const pgRedisAdapter = createAdapterFactory({
    config: {
      adapterId: "aus-staff-pg-redis",
      adapterName: "AUS Staff Realm Adapter",
      supportsNumericIds: false,
      supportsUUIDs: false,
      supportsDates: true,
      supportsBooleans: true,
      supportsJSON: true,
      transaction: false,
      customIdGenerator: () => generateNonSequentialId(21),
    },
    adapter: () => ({
      create: async ({ model, data }) => {
        const rec = data as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id : generateNonSequentialId(21);

        if (model === "session") {
          const token = String(rec.token ?? "");
          const tokenHash = sha256Hex(token);
          const expiresAt =
            rec.expiresAt instanceof Date ? rec.expiresAt : new Date(String(rec.expiresAt));
          const staffId = String(rec.userId ?? "");
          const ipSummary = summarizeIp(
            typeof rec.ipAddress === "string" ? rec.ipAddress : undefined
          );

          const res = await pool.query<StaffSessionRow>(
            `INSERT INTO auth_staff.staff_sessions (
               id, staff_id, token_hash, totp_verified, last_activity_at, expires_at, ip_summary
             ) VALUES ($1,$2,$3,FALSE,NOW(),$4,$5)
             RETURNING *`,
            [id, staffId, tokenHash, expiresAt.toISOString(), ipSummary]
          );
          return mapStaffSessionRow(res.rows[0]!, token) as typeof data;
        }

        if (model === "verification") {
          const expiresAt =
            rec.expiresAt instanceof Date ? rec.expiresAt : new Date(String(rec.expiresAt));
          const ttlSeconds = Math.max(30, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
          const payload = {
            id,
            identifier: String(rec.identifier ?? ""),
            value: String(rec.value ?? ""),
            expiresAt: expiresAt.toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          const serialized = JSON.stringify(payload);
          await redis.set(verifKeyById(id), serialized, "EX", ttlSeconds);
          if (payload.identifier) {
            await redis.set(verifKeyByIdent(payload.identifier), id, "EX", ttlSeconds);
          }
          return {
            ...payload,
            expiresAt,
            createdAt: new Date(payload.createdAt),
            updatedAt: new Date(payload.updatedAt),
          } as unknown as typeof data;
        }

        if (model === "user") {
          throw new AppError(403, "DIRECT_SIGNUP_DISABLED", "Staff accounts are provisioned by Governance");
        }

        throw new AppError(500, "UNSUPPORTED_AUTH_MODEL", `Unsupported staff auth model: ${model}`);
      },

      findOne: async <T>({
        model,
        where,
      }: {
        model: string;
        where: CleanedWhere[];
      }): Promise<T | null> => {
        if (model === "user") {
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            const res = await pool.query<StaffAccountRow>(
              "SELECT * FROM auth_staff.staff_accounts WHERE id = $1 AND status <> 'suspended' LIMIT 1",
              [id]
            );
            return res.rows[0] ? (mapStaffRow(res.rows[0]) as T) : null;
          }
          const email = getWhereValue(where, "email");
          if (typeof email === "string") {
            const res = await pool.query<StaffAccountRow>(
              "SELECT * FROM auth_staff.staff_accounts WHERE LOWER(email) = LOWER($1) AND status <> 'suspended' LIMIT 1",
              [email.trim()]
            );
            return res.rows[0] ? (mapStaffRow(res.rows[0]) as T) : null;
          }
          return null;
        }

        if (model === "session") {
          const token = getWhereValue(where, "token");
          if (typeof token === "string") {
            const res = await pool.query<StaffSessionRow>(
              `SELECT * FROM auth_staff.staff_sessions
               WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
               LIMIT 1`,
              [sha256Hex(token)]
            );
            return res.rows[0] ? (mapStaffSessionRow(res.rows[0], token) as T) : null;
          }
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            const res = await pool.query<StaffSessionRow>(
              `SELECT * FROM auth_staff.staff_sessions
               WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()
               LIMIT 1`,
              [id]
            );
            return res.rows[0] ? (mapStaffSessionRow(res.rows[0]) as T) : null;
          }
          return null;
        }

        if (model === "verification") {
          const id = getWhereValue(where, "id");
          const ident = getWhereValue(where, "identifier");
          let raw: string | null = null;
          if (typeof id === "string") {
            raw = await redis.get(verifKeyById(id));
          } else if (typeof ident === "string") {
            const mappedId = await redis.get(verifKeyByIdent(ident));
            if (mappedId) raw = await redis.get(verifKeyById(mappedId));
          }
          if (!raw) return null;
          const parsed = JSON.parse(raw) as {
            id: string;
            identifier: string;
            value: string;
            expiresAt: string;
            createdAt: string;
            updatedAt: string;
          };
          return {
            ...parsed,
            expiresAt: new Date(parsed.expiresAt),
            createdAt: new Date(parsed.createdAt),
            updatedAt: new Date(parsed.updatedAt),
          } as T;
        }

        return null;
      },

      findMany: async <T>({
        model,
        where,
        limit,
      }: {
        model: string;
        where?: CleanedWhere[];
        limit: number;
      }): Promise<T[]> => {
        if (model === "session") {
          const userId = getWhereValue(where, "userId");
          if (typeof userId === "string") {
            const res = await pool.query<StaffSessionRow>(
              `SELECT * FROM auth_staff.staff_sessions
               WHERE staff_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
               ORDER BY created_at DESC LIMIT $2`,
              [userId, limit]
            );
            return res.rows.map((r) => mapStaffSessionRow(r) as T);
          }
        }
        return [];
      },

      update: async <T>({
        model,
        where,
        update,
      }: {
        model: string;
        where: CleanedWhere[];
        update: T;
      }): Promise<T | null> => {
        const patch = update as Record<string, unknown>;
        if (model === "session") {
          const token = getWhereValue(where, "token");
          const id = getWhereValue(where, "id");
          const expiresAt = patch.expiresAt instanceof Date ? patch.expiresAt : undefined;
          const res =
            typeof token === "string"
              ? await pool.query<StaffSessionRow>(
                  `UPDATE auth_staff.staff_sessions
                   SET expires_at = COALESCE($2, expires_at)
                   WHERE token_hash = $1 AND revoked_at IS NULL
                   RETURNING *`,
                  [sha256Hex(token), expiresAt ? expiresAt.toISOString() : null]
                )
              : typeof id === "string"
                ? await pool.query<StaffSessionRow>(
                    `UPDATE auth_staff.staff_sessions
                     SET expires_at = COALESCE($2, expires_at)
                     WHERE id = $1 AND revoked_at IS NULL
                     RETURNING *`,
                    [id, expiresAt ? expiresAt.toISOString() : null]
                  )
                : { rows: [] as StaffSessionRow[] };
          return res.rows[0]
            ? (mapStaffSessionRow(res.rows[0], typeof token === "string" ? token : undefined) as T)
            : null;
        }

        if (model === "user") {
          const id = getWhereValue(where, "id");
          if (typeof id !== "string") return null;
          const res = await pool.query<StaffAccountRow>(
            `UPDATE auth_staff.staff_accounts
             SET full_name = COALESCE($2, full_name),
                 email_verified = COALESCE($3, email_verified),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [
              id,
              typeof patch.name === "string" ? patch.name : null,
              typeof patch.emailVerified === "boolean" ? patch.emailVerified : null,
            ]
          );
          return res.rows[0] ? (mapStaffRow(res.rows[0]) as T) : null;
        }

        return null;
      },

      updateMany: async () => 0,

      delete: async ({ model, where }) => {
        if (model === "session") {
          const token = getWhereValue(where, "token");
          const id = getWhereValue(where, "id");
          if (typeof token === "string") {
            await pool.query(
              "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'logout' WHERE token_hash = $1 AND revoked_at IS NULL",
              [sha256Hex(token)]
            );
          } else if (typeof id === "string") {
            await pool.query(
              "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'logout' WHERE id = $1 AND revoked_at IS NULL",
              [id]
            );
          }
          return;
        }

        if (model === "verification") {
          const id = getWhereValue(where, "id");
          const ident = getWhereValue(where, "identifier");
          if (typeof id === "string") {
            const raw = await redis.get(verifKeyById(id));
            await redis.del(verifKeyById(id));
            if (raw) {
              const parsed = JSON.parse(raw) as { identifier?: string };
              if (parsed.identifier) await redis.del(verifKeyByIdent(parsed.identifier));
            }
          } else if (typeof ident === "string") {
            const mappedId = await redis.get(verifKeyByIdent(ident));
            await redis.del(verifKeyByIdent(ident));
            if (mappedId) await redis.del(verifKeyById(mappedId));
          }
        }
      },

      deleteMany: async ({ model, where }) => {
        if (model === "session") {
          const userId = getWhereValue(where, "userId");
          const token = getWhereValue(where, "token");
          if (typeof token === "string") {
            const res = await pool.query(
              "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'revoked' WHERE token_hash = $1 AND revoked_at IS NULL",
              [sha256Hex(token)]
            );
            return res.rowCount ?? 0;
          }
          if (typeof userId === "string") {
            const res = await pool.query(
              "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'revoked' WHERE staff_id = $1 AND revoked_at IS NULL",
              [userId]
            );
            return res.rowCount ?? 0;
          }
        }
        return 0;
      },

      count: async () => 0,
    }),
  });

  const auth = betterAuth({
    appName: "Alpha Universal Sneakers Operations",
    secret: env.BETTER_AUTH_SECRET_STAFF,
    baseURL: baseOrigin,
    basePath: "/api/ops/auth",
    trustedOrigins: allowedOrigins,
    database: pgRedisAdapter,
    emailAndPassword: {
      enabled: true,
      password: {
        hash: (password) => hashSecret(password),
        verify: ({ password, hash }) => verifySecret(password, hash),
      },
    },
    emailVerification: {
      expiresIn: 60 * 60 * 24, // 24 hours
      sendVerificationEmail: async ({ user, url }) => {
        await notifications.sendEmail({
          to: user.email,
          subject: "Alpha Universal Sneakers Operations — Verify your staff account",
          text: `Complete your 24-hour staff onboarding verification by visiting: ${url}`,
        });
      },
    },
    session: {
      expiresIn: STAFF_SESSION_TTL_SECONDS,
      disableSessionRefresh: true,
    },
    advanced: {
      cookiePrefix,
      useSecureCookies: env.NODE_ENV === "production",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "strict",
        path: "/",
      },
      database: {
        generateId: () => generateNonSequentialId(21),
      },
    },
  });

  function formatStaffCookieHeader(name: string, value: string, maxAge: number): string {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      "Path=/",
      `Max-Age=${maxAge}`,
      "HttpOnly",
      "SameSite=Strict",
    ];
    if (env.NODE_ENV === "production") parts.push("Secure");
    return parts.join("; ");
  }

  async function issueStaffSession(
    req: FastifyRequest,
    reply: FastifyReply,
    staffId: string,
    opts: { totpVerified: boolean }
  ): Promise<{ sessionId: string; rawToken: string; expiresAt: Date }> {
    const sessionId = `stfs_${generateNonSequentialId(18)}`;
    const rawToken = generateNonSequentialId(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + STAFF_SESSION_TTL_SECONDS * 1000);
    const ipSummary = summarizeIp(req.ip);

    await pool.query(
      `INSERT INTO auth_staff.staff_sessions (
         id, staff_id, token_hash, totp_verified, last_activity_at, expires_at, ip_summary
       ) VALUES ($1,$2,$3,$4,NOW(),$5,$6)`,
      [sessionId, staffId, tokenHash, opts.totpVerified, expiresAt.toISOString(), ipSummary]
    );

    if (opts.totpVerified) {
      await pool.query(
        `UPDATE auth_staff.staff_accounts
         SET presence_status = 'online', last_seen_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [staffId]
      );
    }

    const signature = await makeSignature(rawToken, env.BETTER_AUTH_SECRET_STAFF);
    const cookieVal = `${rawToken}.${signature}`;
    reply.header(
      "Set-Cookie",
      formatStaffCookieHeader(sessionCookieName, cookieVal, STAFF_SESSION_TTL_SECONDS)
    );
    return { sessionId, rawToken, expiresAt };
  }

  function clearStaffCookie(reply: FastifyReply): void {
    reply.header("Set-Cookie", formatStaffCookieHeader(sessionCookieName, "", 0));
  }

  function headersFromFastify(req: FastifyRequest): Headers {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
      else if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      }
    }
    return headers;
  }

  async function requireStaffSession(
    req: FastifyRequest,
    reply: FastifyReply,
    opts: {
      allowPendingTotp?: boolean;
      allowedRoles?: StaffRole[];
    } = {}
  ): Promise<{ staff: StaffAccountRow; session: StaffSessionRow; rawToken: string }> {
    const baSession = await auth.api.getSession({ headers: headersFromFastify(req) });
    if (!baSession?.session?.token || !baSession.user?.id) {
      throw new AppError(401, "UNAUTHORIZED", "Staff authentication required");
    }

    const rawToken = baSession.session.token;
    const tokenHash = sha256Hex(rawToken);
    const sessRes = await pool.query<StaffSessionRow>(
      `SELECT * FROM auth_staff.staff_sessions
       WHERE token_hash = $1 AND staff_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [tokenHash, baSession.user.id]
    );
    const session = sessRes.rows[0];
    if (!session) {
      clearStaffCookie(reply);
      throw new AppError(401, "UNAUTHORIZED", "Staff session is invalid or revoked");
    }

    const staffRes = await pool.query<StaffAccountRow>(
      "SELECT * FROM auth_staff.staff_accounts WHERE id = $1 LIMIT 1",
      [session.staff_id]
    );
    const staff = staffRes.rows[0];
    if (!staff) {
      clearStaffCookie(reply);
      throw new AppError(401, "UNAUTHORIZED", "Staff account not found");
    }

    if (staff.status === "suspended") {
      await pool.query(
        "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'account_suspended' WHERE id = $1 AND revoked_at IS NULL",
        [session.id]
      );
      clearStaffCookie(reply);
      throw new AppError(403, "ACCOUNT_SUSPENDED", "Staff account is suspended");
    }

    // Role-scoped idle timeout check BEFORE touching last_activity_at:
    // 30m for ordinary_admin and admin_manager, 15m for developer
    const idleTimeoutMinutes = ROLE_IDLE_TIMEOUT_MINUTES[staff.role];
    const maxIdleMs = idleTimeoutMinutes * 60 * 1000;
    const lastActivityMs = new Date(session.last_activity_at).getTime();
    if (Date.now() - lastActivityMs > maxIdleMs) {
      await pool.query(
        "UPDATE auth_staff.staff_sessions SET revoked_at = NOW(), revoked_reason = 'idle_timeout' WHERE id = $1 AND revoked_at IS NULL",
        [session.id]
      );
      await pool.query(
        "UPDATE auth_staff.staff_accounts SET presence_status = 'offline', updated_at = NOW() WHERE id = $1",
        [staff.id]
      );
      await appendAuditLog(pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "SESSION_IDLE_TIMEOUT",
        targetType: "staff_session",
        targetId: session.id,
        beforeJson: { presenceStatus: staff.presence_status, lastActivityAt: session.last_activity_at },
        afterJson: { revokedReason: "idle_timeout", idleTimeoutMinutes },
        ipSummary: summarizeIp(req.ip),
        reason: `Exceeded ${idleTimeoutMinutes}m role idle limit`,
      });
      clearStaffCookie(reply);
      throw new AppError(
        401,
        "SESSION_IDLE_TIMEOUT",
        `Session expired after ${idleTimeoutMinutes} minutes of inactivity`
      );
    }

    if (!opts.allowPendingTotp) {
      if (!staff.email_verified) {
        throw new AppError(403, "ONBOARDING_EMAIL_REQUIRED", "Complete 24-hour email verification first");
      }
      if (staff.status !== "active") {
        throw new AppError(
          403,
          "ONBOARDING_TOTP_REQUIRED",
          "Complete Google Authenticator TOTP onboarding before accessing Operations"
        );
      }
      // Enforce Step 2 TOTP strictly whenever staff account has TOTP linked (AUTH-130-01)
      if (staff.totp_enabled && !session.totp_verified) {
        throw new AppError(
          403,
          "ONBOARDING_TOTP_REQUIRED",
          "Complete Google Authenticator TOTP verification before accessing Operations"
        );
      }
    }

    if (opts.allowedRoles && !opts.allowedRoles.includes(staff.role)) {
      throw new AppError(403, "FORBIDDEN", "Insufficient staff role permissions");
    }

    await pool.query(
      "UPDATE auth_staff.staff_sessions SET last_activity_at = NOW() WHERE id = $1",
      [session.id]
    );

    return { staff, session, rawToken };
  }

  return {
    auth,
    sessionCookieName,
    allowedOrigins,
    issueStaffSession,
    clearStaffCookie,
    headersFromFastify,
    requireStaffSession,
  };
}

export type StaffAuthRealm = ReturnType<typeof createStaffAuthRealm>;
