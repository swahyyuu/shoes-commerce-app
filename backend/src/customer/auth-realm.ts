import type { FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { betterAuth } from "better-auth";
import { createAdapterFactory, type CleanedWhere } from "better-auth/adapters";
import { makeSignature } from "better-auth/crypto";
import {
  AppError,
  computeBlindIndex,
  decryptPii,
  generateNonSequentialId,
  getAllowedShopOrigins,
  hashSecret,
  sha256Hex,
  summarizeIp,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
} from "../common/index.js";

export const CUSTOMER_SESSION_IDLE_TIMEOUT_SECONDS = 30 * 60; // 30 minutes sliding idle TTL
export const CUSTOMER_SESSION_ABSOLUTE_MAX_SECONDS = 24 * 60 * 60; // 24 hours hard absolute cap
export const CUSTOMER_SESSION_WARNING_WINDOW_SECONDS = 120; // 2 minutes pre-expiry warning
export const CUSTOMER_SESSION_TTL_SECONDS = CUSTOMER_SESSION_IDLE_TIMEOUT_SECONDS;
export const CUSTOMER_STEP_UP_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const CUSTOMER_COOKIE_PREFIX = "aus_cust";
export const CUSTOMER_SESSION_COOKIE_BASE = `${CUSTOMER_COOKIE_PREFIX}.session_token`;

export interface CustomerSessionTiming {
  expiresAt: string;
  absoluteExpiresAt: string;
  idleTimeoutSeconds: number;
  warningWindowSeconds: number;
}

export function computeCustomerAbsoluteExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + CUSTOMER_SESSION_ABSOLUTE_MAX_SECONDS * 1000);
}

export function formatCustomerSessionTiming(
  session: Pick<CustomerSessionRow, "created_at" | "expires_at">
): CustomerSessionTiming {
  const absoluteExpiresAt = computeCustomerAbsoluteExpiresAt(session.created_at);
  const effectiveExpiresAt =
    session.expires_at.getTime() <= absoluteExpiresAt.getTime()
      ? session.expires_at
      : absoluteExpiresAt;
  return {
    expiresAt: effectiveExpiresAt.toISOString(),
    absoluteExpiresAt: absoluteExpiresAt.toISOString(),
    idleTimeoutSeconds: CUSTOMER_SESSION_IDLE_TIMEOUT_SECONDS,
    warningWindowSeconds: CUSTOMER_SESSION_WARNING_WINDOW_SECONDS,
  };
}

export interface CustomerUserRow {
  id: string;
  full_name: string;
  email_enc: string;
  email_hmac: string;
  email_masked: string;
  phone_enc: string | null;
  phone_hmac: string | null;
  phone_masked: string | null;
  google_sub: string | null;
  password_hash: string | null;
  pin_setup_required: boolean;
  email_verified: boolean;
  phone_verified: boolean;
  terms_version: string;
  terms_accepted_at: Date;
  theme_preference: "light" | "dark" | "system";
  avatar_path: string | null;
  status: "active" | "anonymized";
  last_active_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface CustomerSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  device_label: string;
  ip_summary: string;
  expires_at: Date;
  last_active_at: Date;
  last_step_up_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

interface PasskeyRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: string | number;
  device_type: string;
  backed_up: boolean;
  transports: string | null;
  name: string | null;
  created_at: Date;
}

function getWhereValue(where: CleanedWhere[] | undefined, field: string): unknown {
  return where?.find((w) => w.field === field)?.value;
}

function mapUserRow(row: CustomerUserRow, env: AppEnv): Record<string, unknown> {
  return {
    id: row.id,
    name: row.full_name,
    email: decryptPii(row.email_enc, env.PII_ENCRYPTION_KEY_HEX),
    emailVerified: row.email_verified,
    image: row.avatar_path,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function mapSessionRow(row: CustomerSessionRow, rawToken?: string): Record<string, unknown> {
  return {
    id: row.id,
    userId: row.user_id,
    token: rawToken ?? row.token_hash,
    expiresAt: new Date(row.expires_at),
    ipAddress: row.ip_summary,
    userAgent: row.device_label,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.last_active_at),
  };
}

function mapPasskeyRow(row: PasskeyRow): Record<string, unknown> {
  return {
    id: row.id,
    userId: row.user_id,
    credentialID: row.credential_id,
    publicKey: row.public_key,
    counter: Number(row.counter),
    deviceType: row.device_type,
    backedUp: row.backed_up,
    transports: row.transports ?? undefined,
    name: row.name ?? undefined,
    createdAt: new Date(row.created_at),
  };
}

export function createCustomerAuthRealm(
  env: AppEnv,
  pool: Pool,
  redis: Redis,
  notifications: INotificationDeliveryAdapter
) {
  const allowedOrigins = getAllowedShopOrigins(env);
  const baseOrigin = allowedOrigins[0]!;
  const cookiePrefix = CUSTOMER_COOKIE_PREFIX;
  const sessionCookieName = env.NODE_ENV === "production"
    ? `__Secure-${CUSTOMER_SESSION_COOKIE_BASE}`
    : CUSTOMER_SESSION_COOKIE_BASE;

  const verifKeyById = (id: string) => `ba:cust:verif:id:${id}`;
  const verifKeyByIdent = (ident: string) => `ba:cust:verif:ident:${sha256Hex(ident)}`;

  const pgRedisAdapter = createAdapterFactory({
    config: {
      adapterId: "aus-customer-pg-redis",
      adapterName: "AUS Customer Realm Adapter",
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
          const expiresAt = rec.expiresAt instanceof Date ? rec.expiresAt : new Date(String(rec.expiresAt));
          const userId = String(rec.userId ?? "");
          const deviceLabel = String(rec.userAgent ?? "Web Browser").slice(0, 120);
          const ipSummary = summarizeIp(typeof rec.ipAddress === "string" ? rec.ipAddress : undefined);

          const res = await pool.query<CustomerSessionRow>(
            `INSERT INTO auth_customer.sessions (
               id, user_id, token_hash, device_label, ip_summary, expires_at, last_active_at
             ) VALUES ($1,$2,$3,$4,$5,$6,NOW())
             RETURNING *`,
            [id, userId, tokenHash, deviceLabel, ipSummary, expiresAt.toISOString()]
          );
          return mapSessionRow(res.rows[0]!, token) as typeof data;
        }

        if (model === "passkey") {
          const res = await pool.query<PasskeyRow>(
            `INSERT INTO auth_customer.passkeys (
               id, user_id, credential_id, public_key, counter, device_type, backed_up, transports, name
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING *`,
            [
              id,
              String(rec.userId),
              String(rec.credentialID),
              String(rec.publicKey),
              Number(rec.counter ?? 0),
              String(rec.deviceType ?? "singleDevice"),
              Boolean(rec.backedUp ?? false),
              typeof rec.transports === "string" ? rec.transports : null,
              typeof rec.name === "string" ? rec.name : null,
            ]
          );
          return mapPasskeyRow(res.rows[0]!) as typeof data;
        }

        if (model === "verification") {
          const expiresAt = rec.expiresAt instanceof Date ? rec.expiresAt : new Date(String(rec.expiresAt));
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
          throw new AppError(403, "DIRECT_SIGNUP_DISABLED", "Use /api/store/auth/register");
        }

        throw new AppError(500, "UNSUPPORTED_AUTH_MODEL", `Unsupported auth model: ${model}`);
      },

      findOne: async <T>({ model, where }: { model: string; where: CleanedWhere[] }): Promise<T | null> => {
        if (model === "user") {
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            const res = await pool.query<CustomerUserRow>(
              "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
              [id]
            );
            return res.rows[0] ? (mapUserRow(res.rows[0], env) as T) : null;
          }
          const email = getWhereValue(where, "email");
          if (typeof email === "string") {
            const res = await pool.query<CustomerUserRow>(
              "SELECT * FROM auth_customer.users WHERE email_hmac = $1 AND status = 'active' LIMIT 1",
              [computeBlindIndex(email, env.PII_HMAC_KEY_HEX)]
            );
            return res.rows[0] ? (mapUserRow(res.rows[0], env) as T) : null;
          }
          return null;
        }

        if (model === "session") {
          const token = getWhereValue(where, "token");
          if (typeof token === "string") {
            const res = await pool.query<CustomerSessionRow>(
              `SELECT * FROM auth_customer.sessions
               WHERE token_hash = $1
                 AND revoked_at IS NULL
                 AND expires_at > NOW()
                 AND created_at + INTERVAL '24 hours' > NOW()
               LIMIT 1`,
              [sha256Hex(token)]
            );
            return res.rows[0] ? (mapSessionRow(res.rows[0], token) as T) : null;
          }
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            const res = await pool.query<CustomerSessionRow>(
              `SELECT * FROM auth_customer.sessions
               WHERE id = $1
                 AND revoked_at IS NULL
                 AND expires_at > NOW()
                 AND created_at + INTERVAL '24 hours' > NOW()
               LIMIT 1`,
              [id]
            );
            return res.rows[0] ? (mapSessionRow(res.rows[0]) as T) : null;
          }
          return null;
        }

        if (model === "passkey") {
          const credId = getWhereValue(where, "credentialID");
          if (typeof credId === "string") {
            const res = await pool.query<PasskeyRow>(
              "SELECT * FROM auth_customer.passkeys WHERE credential_id = $1 LIMIT 1",
              [credId]
            );
            return res.rows[0] ? (mapPasskeyRow(res.rows[0]) as T) : null;
          }
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            const res = await pool.query<PasskeyRow>(
              "SELECT * FROM auth_customer.passkeys WHERE id = $1 LIMIT 1",
              [id]
            );
            return res.rows[0] ? (mapPasskeyRow(res.rows[0]) as T) : null;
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

      findMany: async <T>({ model, where, limit }: { model: string; where?: CleanedWhere[]; limit: number }): Promise<T[]> => {
        if (model === "passkey") {
          const userId = getWhereValue(where, "userId");
          const res = typeof userId === "string"
            ? await pool.query<PasskeyRow>(
                "SELECT * FROM auth_customer.passkeys WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
                [userId, limit]
              )
            : await pool.query<PasskeyRow>(
                "SELECT * FROM auth_customer.passkeys ORDER BY created_at DESC LIMIT $1",
                [limit]
              );
          return res.rows.map((r) => mapPasskeyRow(r) as T);
        }

        if (model === "session") {
          const userId = getWhereValue(where, "userId");
          if (typeof userId === "string") {
            const res = await pool.query<CustomerSessionRow>(
              `SELECT * FROM auth_customer.sessions
               WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
               ORDER BY created_at DESC LIMIT $2`,
              [userId, limit]
            );
            return res.rows.map((r) => mapSessionRow(r) as T);
          }
          return [];
        }

        return [];
      },

      update: async <T>({ model, where, update }: { model: string; where: CleanedWhere[]; update: T }): Promise<T | null> => {
        const patch = update as Record<string, unknown>;
        if (model === "session") {
          const token = getWhereValue(where, "token");
          const id = getWhereValue(where, "id");
          const expiresAt = patch.expiresAt instanceof Date ? patch.expiresAt : undefined;
          const res = typeof token === "string"
            ? await pool.query<CustomerSessionRow>(
                `UPDATE auth_customer.sessions
                 SET expires_at = COALESCE($2, expires_at), last_active_at = NOW()
                 WHERE token_hash = $1 AND revoked_at IS NULL
                 RETURNING *`,
                [sha256Hex(token), expiresAt ? expiresAt.toISOString() : null]
              )
            : typeof id === "string"
              ? await pool.query<CustomerSessionRow>(
                  `UPDATE auth_customer.sessions
                   SET expires_at = COALESCE($2, expires_at), last_active_at = NOW()
                   WHERE id = $1 AND revoked_at IS NULL
                   RETURNING *`,
                  [id, expiresAt ? expiresAt.toISOString() : null]
                )
              : { rows: [] as CustomerSessionRow[] };
          return res.rows[0]
            ? (mapSessionRow(res.rows[0], typeof token === "string" ? token : undefined) as T)
            : null;
        }

        if (model === "passkey") {
          const id = getWhereValue(where, "id");
          if (typeof id !== "string") return null;
          const res = await pool.query<PasskeyRow>(
            `UPDATE auth_customer.passkeys
             SET counter = COALESCE($2, counter),
                 name = COALESCE($3, name),
                 backed_up = COALESCE($4, backed_up)
             WHERE id = $1
             RETURNING *`,
            [
              id,
              typeof patch.counter === "number" ? patch.counter : null,
              typeof patch.name === "string" ? patch.name : null,
              typeof patch.backedUp === "boolean" ? patch.backedUp : null,
            ]
          );
          return res.rows[0] ? (mapPasskeyRow(res.rows[0]) as T) : null;
        }

        if (model === "user") {
          const id = getWhereValue(where, "id");
          if (typeof id !== "string") return null;
          const res = await pool.query<CustomerUserRow>(
            `UPDATE auth_customer.users
             SET full_name = COALESCE($2, full_name),
                 email_verified = COALESCE($3, email_verified),
                 updated_at = NOW()
             WHERE id = $1 AND status = 'active'
             RETURNING *`,
            [
              id,
              typeof patch.name === "string" ? patch.name : null,
              typeof patch.emailVerified === "boolean" ? patch.emailVerified : null,
            ]
          );
          return res.rows[0] ? (mapUserRow(res.rows[0], env) as T) : null;
        }

        return null;
      },

      updateMany: async ({ model, where, update }) => {
        if (model === "session") {
          const userId = getWhereValue(where, "userId");
          const patch = update as Record<string, unknown>;
          if (typeof userId === "string" && patch.expiresAt instanceof Date) {
            const res = await pool.query(
              "UPDATE auth_customer.sessions SET expires_at = $2, last_active_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
              [userId, patch.expiresAt.toISOString()]
            );
            return res.rowCount ?? 0;
          }
        }
        return 0;
      },

      delete: async ({ model, where }) => {
        if (model === "session") {
          const token = getWhereValue(where, "token");
          const id = getWhereValue(where, "id");
          if (typeof token === "string") {
            await pool.query(
              "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
              [sha256Hex(token)]
            );
          } else if (typeof id === "string") {
            await pool.query(
              "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
              [id]
            );
          }
          return;
        }

        if (model === "passkey") {
          const id = getWhereValue(where, "id");
          if (typeof id === "string") {
            await pool.query("DELETE FROM auth_customer.passkeys WHERE id = $1", [id]);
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
              "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
              [sha256Hex(token)]
            );
            return res.rowCount ?? 0;
          }
          if (typeof userId === "string") {
            const res = await pool.query(
              "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
              [userId]
            );
            return res.rowCount ?? 0;
          }
        }
        if (model === "verification") {
          const ident = getWhereValue(where, "identifier");
          if (typeof ident === "string") {
            const mappedId = await redis.get(verifKeyByIdent(ident));
            await redis.del(verifKeyByIdent(ident));
            if (mappedId) await redis.del(verifKeyById(mappedId));
            return mappedId ? 1 : 0;
          }
        }
        return 0;
      },

      count: async ({ model, where }) => {
        if (model === "passkey") {
          const userId = getWhereValue(where, "userId");
          const res = typeof userId === "string"
            ? await pool.query<{ count: number }>(
                "SELECT COUNT(*)::int AS count FROM auth_customer.passkeys WHERE user_id = $1",
                [userId]
              )
            : await pool.query<{ count: number }>(
                "SELECT COUNT(*)::int AS count FROM auth_customer.passkeys"
              );
          return res.rows[0]?.count ?? 0;
        }
        return 0;
      },
    }),
  });

  const auth = betterAuth({
    appName: "Alpha Universal Sneakers",
    secret: env.BETTER_AUTH_SECRET_CUSTOMER,
    baseURL: baseOrigin,
    basePath: "/api/store/auth",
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
      sendVerificationEmail: async ({ user, url }) => {
        await notifications.sendEmail({
          to: user.email,
          subject: "Alpha Universal Sneakers — Verify your email",
          text: `Verify your email address by visiting: ${url}`,
        });
      },
    },
    session: {
      expiresIn: CUSTOMER_SESSION_IDLE_TIMEOUT_SECONDS,
      disableSessionRefresh: true,
    },
    // Customer passkey plugin unmounted in v1.2.0 (#34/#33); auth_customer.passkeys kept per expand-and-contract.
    advanced: {
      cookiePrefix,
      useSecureCookies: env.NODE_ENV === "production",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
      database: {
        generateId: () => generateNonSequentialId(21),
      },
    },
  });

  function formatCookieHeader(name: string, value: string, maxAge: number): string {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      "Path=/",
      `Max-Age=${maxAge}`,
      "HttpOnly",
      "SameSite=Lax",
    ];
    if (env.NODE_ENV === "production") parts.push("Secure");
    return parts.join("; ");
  }

  async function issueCustomerSession(
    req: FastifyRequest,
    reply: FastifyReply,
    userId: string,
    opts: { stepUp?: boolean } = {}
  ): Promise<{ sessionId: string; rawToken: string; expiresAt: Date }> {
    const sessionId = generateNonSequentialId(21);
    const rawToken = generateNonSequentialId(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_TTL_SECONDS * 1000);
    const deviceLabel = String(req.headers["user-agent"] ?? "Web Browser").slice(0, 120);
    const ipSummary = summarizeIp(req.ip);

    await pool.query(
      `INSERT INTO auth_customer.sessions (
         id, user_id, token_hash, device_label, ip_summary, expires_at, last_active_at, last_step_up_at
       ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7)`,
      [
        sessionId,
        userId,
        tokenHash,
        deviceLabel,
        ipSummary,
        expiresAt.toISOString(),
        opts.stepUp ? new Date().toISOString() : null,
      ]
    );
    await pool.query(
      "UPDATE auth_customer.users SET last_active_at = NOW(), updated_at = NOW() WHERE id = $1",
      [userId]
    );

    const signature = await makeSignature(rawToken, env.BETTER_AUTH_SECRET_CUSTOMER);
    const cookieVal = `${rawToken}.${signature}`;
    reply.header(
      "Set-Cookie",
      formatCookieHeader(sessionCookieName, cookieVal, CUSTOMER_SESSION_TTL_SECONDS)
    );
    return { sessionId, rawToken, expiresAt };
  }

  function clearCustomerCookie(reply: FastifyReply): void {
    reply.header("Set-Cookie", formatCookieHeader(sessionCookieName, "", 0));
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

  async function resolveCustomerSession(req: FastifyRequest): Promise<{
    user: CustomerUserRow;
    session: CustomerSessionRow;
    rawToken: string;
  } | null> {
    const baSession = await auth.api.getSession({ headers: headersFromFastify(req) });
    if (!baSession?.session?.token || !baSession.user?.id) return null;

    const rawToken = baSession.session.token;
    const tokenHash = sha256Hex(rawToken);
    const sessRes = await pool.query<CustomerSessionRow>(
      `SELECT * FROM auth_customer.sessions
       WHERE token_hash = $1
         AND user_id = $2
         AND revoked_at IS NULL
         AND expires_at > NOW()
         AND created_at + INTERVAL '24 hours' > NOW()
       LIMIT 1`,
      [tokenHash, baSession.user.id]
    );
    const session = sessRes.rows[0];
    if (!session) return null;

    const userRes = await pool.query<CustomerUserRow>(
      "SELECT * FROM auth_customer.users WHERE id = $1 AND status = 'active' LIMIT 1",
      [session.user_id]
    );
    const user = userRes.rows[0];
    if (!user) return null;

    return { user, session, rawToken };
  }

  async function refreshCustomerSession(
    req: FastifyRequest,
    reply: FastifyReply
  ): Promise<CustomerSessionTiming> {
    const resolved = await resolveCustomerSession(req);
    if (!resolved) {
      clearCustomerCookie(reply);
      throw new AppError(401, "UNAUTHORIZED", "Session expired or invalid");
    }

    const { user, session, rawToken } = resolved;
    const nowMs = Date.now();
    const absoluteExpiresAt = computeCustomerAbsoluteExpiresAt(session.created_at);
    if (nowMs >= absoluteExpiresAt.getTime()) {
      await pool.query(
        "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
        [session.id]
      );
      clearCustomerCookie(reply);
      throw new AppError(401, "SESSION_EXPIRED", "Maximum 24-hour session duration reached");
    }

    const candidateMs = nowMs + CUSTOMER_SESSION_IDLE_TIMEOUT_SECONDS * 1000;
    const nextExpiresAt = new Date(Math.min(candidateMs, absoluteExpiresAt.getTime()));
    const remainingCookieSeconds = Math.max(
      1,
      Math.floor((nextExpiresAt.getTime() - nowMs) / 1000)
    );

    const updatedRes = await pool.query<CustomerSessionRow>(
      `UPDATE auth_customer.sessions
       SET expires_at = $2, last_active_at = NOW()
       WHERE id = $1 AND revoked_at IS NULL
       RETURNING *`,
      [session.id, nextExpiresAt.toISOString()]
    );
    const updated = updatedRes.rows[0];
    if (!updated) {
      clearCustomerCookie(reply);
      throw new AppError(401, "UNAUTHORIZED", "Session revoked");
    }

    await pool.query(
      "UPDATE auth_customer.users SET last_active_at = NOW(), updated_at = NOW() WHERE id = $1",
      [user.id]
    );

    const signature = await makeSignature(rawToken, env.BETTER_AUTH_SECRET_CUSTOMER);
    const cookieVal = `${rawToken}.${signature}`;
    reply.header(
      "Set-Cookie",
      formatCookieHeader(sessionCookieName, cookieVal, remainingCookieSeconds)
    );

    return formatCustomerSessionTiming(updated);
  }

  async function requireCustomerSession(
    req: FastifyRequest,
    opts: { requireFreshStepUp?: boolean } = {}
  ): Promise<{ user: CustomerUserRow; session: CustomerSessionRow; rawToken: string }> {
    const resolved = await resolveCustomerSession(req);
    if (!resolved) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }
    if (opts.requireFreshStepUp) {
      const stepUpMs = resolved.session.last_step_up_at?.getTime() ?? 0;
      if (!stepUpMs || Date.now() - stepUpMs > CUSTOMER_STEP_UP_WINDOW_MS) {
        throw new AppError(
          403,
          "STEP_UP_REQUIRED",
          "Fresh PIN or OTP verification within the last 5 minutes is required"
        );
      }
    }
    return resolved;
  }

  return {
    auth,
    sessionCookieName,
    allowedOrigins,
    issueCustomerSession,
    clearCustomerCookie,
    headersFromFastify,
    resolveCustomerSession,
    requireCustomerSession,
    refreshCustomerSession,
  };
}

export type CustomerAuthRealm = ReturnType<typeof createCustomerAuthRealm>;
