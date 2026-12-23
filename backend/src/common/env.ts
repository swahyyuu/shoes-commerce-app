import { z } from "zod";

const nonPlaceholderSecret = z
  .string()
  .min(32, "must be at least 32 characters")
  .refine((v) => !/<replace/i.test(v), "must not contain a <replace> placeholder");

const hexKey32 = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, "must be exactly 64 hex characters (32 bytes)");

const pgUrl = z
  .string()
  .refine((v) => {
    try {
      const u = new URL(v);
      return (
        (u.protocol === "postgres:" || u.protocol === "postgresql:") &&
        u.username.length > 0 &&
        u.password.length > 0 &&
        !/<replace>/i.test(v)
      );
    } catch {
      return false;
    }
  }, "must be a valid postgres:// URL with username and password (no <replace> placeholder)");

const redisAuthUrl = z
  .string()
  .refine((v) => {
    try {
      const u = new URL(v);
      return (
        (u.protocol === "redis:" || u.protocol === "rediss:") &&
        u.password.length > 0 &&
        !/<replace>/i.test(v)
      );
    } catch {
      return false;
    }
  }, "must be an authenticated redis:// or rediss:// URL with a password");

const originUrl = z
  .string()
  .refine((v) => {
    if (v === "*") return false;
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "must be an explicit http:// or https:// origin (wildcards forbidden)");

const optionalNonEmpty = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().min(1).optional()
);

const optionalHttpUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .trim()
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === "http:" || u.protocol === "https:";
      } catch {
        return false;
      }
    }, "must be a valid http:// or https:// URL")
    .optional()
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    APP_ENV: z.enum(["local", "ci", "staging", "production"]),
    DATABASE_URL_MIGRATOR: pgUrl,
    DATABASE_URL_CUSTOMER: pgUrl,
    DATABASE_URL_OPS: pgUrl,
    DATABASE_URL_ANALYTICS_RO: pgUrl,
    DATABASE_URL_WORKER: pgUrl,
    REDIS_URL: redisAuthUrl,
    BETTER_AUTH_SECRET_CUSTOMER: nonPlaceholderSecret,
    BETTER_AUTH_SECRET_STAFF: nonPlaceholderSecret,
    PAYMENT_WEBHOOK_SECRET: nonPlaceholderSecret,
    PII_ENCRYPTION_KEY_HEX: hexKey32,
    PII_HMAC_KEY_HEX: hexKey32,
    CORS_ORIGIN_SHOP: originUrl,
    CORS_ORIGIN_OPS: originUrl,
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535),
    SMTP_FROM: z.string().email(),
    UPLOAD_DIR: z.string().min(1),
    GOOGLE_CLIENT_ID: optionalNonEmpty,
    GOOGLE_CLIENT_SECRET: optionalNonEmpty,
    GOOGLE_CALLBACK_URL: optionalHttpUrl,
    CADDY_HTTP_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    HOST: z.string().min(1).default("127.0.0.1"),
    CUSTOMER_API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    ADMIN_DEV_API_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  })
  .superRefine((data, ctx) => {
    if (data.BETTER_AUTH_SECRET_CUSTOMER === data.BETTER_AUTH_SECRET_STAFF) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["BETTER_AUTH_SECRET_STAFF"],
        message: "must differ from BETTER_AUTH_SECRET_CUSTOMER",
      });
    }
    if (
      data.PAYMENT_WEBHOOK_SECRET === data.BETTER_AUTH_SECRET_CUSTOMER ||
      data.PAYMENT_WEBHOOK_SECRET === data.BETTER_AUTH_SECRET_STAFF
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PAYMENT_WEBHOOK_SECRET"],
        message: "must differ from Better Auth secrets",
      });
    }
    if (
      data.PII_ENCRYPTION_KEY_HEX.toLowerCase() ===
      data.PII_HMAC_KEY_HEX.toLowerCase()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PII_HMAC_KEY_HEX"],
        message: "must differ from PII_ENCRYPTION_KEY_HEX",
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

/** Fail-fast Zod validation; never echoes raw env values in error messages. */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join(".") || "env"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration — ${details}`);
  }
  return result.data;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) cachedEnv = parseEnv(process.env);
  return cachedEnv;
}

/** Explicit deduplicated storefront origins allowed for CORS & Better Auth CSRF. */
export function getAllowedShopOrigins(env: AppEnv): string[] {
  const origins = new Set<string>([new URL(env.CORS_ORIGIN_SHOP).origin]);
  if (env.APP_ENV === "local") {
    origins.add(`http://shop.localhost:${env.CADDY_HTTP_PORT}`);
    origins.add("http://shop.localhost");
    origins.add("http://127.0.0.1:5173");
    origins.add("http://localhost:5173");
  }
  return [...origins];
}

export function isGoogleOAuthConfigured(env: Pick<AppEnv, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GOOGLE_CALLBACK_URL">): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID &&
    env.GOOGLE_CLIENT_SECRET &&
    env.GOOGLE_CALLBACK_URL &&
    !/<replace/i.test(env.GOOGLE_CLIENT_ID) &&
    !/<replace/i.test(env.GOOGLE_CLIENT_SECRET)
  );
}

/** Explicit deduplicated operations/dev origins allowed for CORS & Better Auth Staff CSRF. */
export function getAllowedOpsOrigins(env: AppEnv): string[] {
  const origins = new Set<string>([new URL(env.CORS_ORIGIN_OPS).origin]);
  if (env.APP_ENV === "local") {
    origins.add(`http://ops.localhost:${env.CADDY_HTTP_PORT}`);
    origins.add("http://ops.localhost");
    origins.add("http://127.0.0.1:5174");
    origins.add("http://localhost:5174");
  }
  return [...origins];
}
