import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import {
  AppError,
  createLogger,
  createRedisClient,
  createRolePool,
  getAllowedShopOrigins,
  LocalDiskStorageAdapter,
  MailpitAndSandboxOtpAdapter,
  RedisPubSubSseAdapter,
  RedisSlidingWindowAdapter,
  SandboxIdrPaymentAdapter,
  TICKET_EVIDENCE_MAX_BYTES,
  type AppEnv,
  type IRealtimeBrokerAdapter,
} from "../common/index.js";
import { createCustomerAuthRealm } from "./auth-realm.js";
import { registerCustomerAuthRoutes } from "./routes/auth.js";
import { registerProfilePrivacyRoutes } from "./routes/profile-privacy.js";
import { registerCatalogRoutes } from "./routes/catalog.js";
import { registerWishlistRoutes } from "./routes/wishlist.js";
import { registerCartCheckoutRoutes } from "./routes/cart-checkout.js";
import { registerOrdersReviewsReturnsRoutes } from "./routes/orders-reviews-returns.js";
import { registerHelpRoutes } from "./routes/help.js";
import { registerCustomerChatAndNotificationRoutes } from "./routes/chat-notifications.js";
import { registerCustomerNotificationRoutes } from "./routes/notifications.js";
import { registerCustomerPinResetRoutes } from "./routes/pin-reset.js";
import { registerCustomerSessionRefreshRoutes } from "./routes/session-refresh.js";
import { registerStorePaymentMethodsRoutes } from "./routes/payment-methods.js";

export interface BuildCustomerAppOptions {
  env: AppEnv;
  rateLimits?: {
    catalogPerMin?: number;
    searchPerMin?: number;
  };
}

export interface CustomerAppInstance {
  app: FastifyInstance;
  pool: Pool;
  redis: Redis;
  close: () => Promise<void>;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function buildCustomerApp(
  options: BuildCustomerAppOptions
): Promise<CustomerAppInstance> {
  const { env } = options;
  const logger = createLogger({ service: "customer-api" });
  const pool = createRolePool("customer", env);
  const redis = createRedisClient(env);
  const allowedOrigins = getAllowedShopOrigins(env);
  const notifications = new MailpitAndSandboxOtpAdapter(env, pool);
  const rateLimiter = new RedisSlidingWindowAdapter(redis);
  const paymentGateway = new SandboxIdrPaymentAdapter(env.PAYMENT_WEBHOOK_SECRET);
  const storage = new LocalDiskStorageAdapter(env.UPLOAD_DIR);
  const realtimeBroker: IRealtimeBrokerAdapter = new RedisPubSubSseAdapter(redis);
  const realm = createCustomerAuthRealm(env, pool, redis, notifications);

  const app = Fastify({
    loggerInstance: logger as unknown as FastifyBaseLogger,
    trustProxy: (_address, hop) => hop <= 1,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cors, {
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
  });

  await app.register(multipart, {
    limits: {
      fileSize: TICKET_EVIDENCE_MAX_BYTES,
      files: 10,
      fields: 16,
      fieldSize: 32 * 1024,
    },
  });

  // Security headers + strict Origin CSRF check for cookie-authenticated mutations
  app.addHook("onRequest", async (req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("X-Permitted-Cross-Domain-Policies", "none");

    if (env.NODE_ENV === "production") {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }

    if (MUTATING_METHODS.has(req.method) && req.headers.origin) {
      if (!allowedOrigins.includes(req.headers.origin)) {
        throw new AppError(403, "INVALID_ORIGIN", "Origin not allowed");
      }
    }
  });

  // Safe error envelope — never leak stack traces or raw SQL errors.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.details ?? {}),
      });
    }
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({
        error: "REQUEST_ERROR",
        message: "Invalid request",
      });
    }
    logger.error({
      event: "UNHANDLED_ERROR",
      errName: err instanceof Error ? err.name : "Error",
      errMsg: err instanceof Error ? err.message : String(err),
    });
    return reply.status(500).send({
      error: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
    });
  });

  // Liveness & readiness probes (root + Caddy /api/store prefix)
  const healthHandler = async () => ({ status: "ok", service: "customer-api" });
  const readyHandler = async (_req: unknown, reply: import("fastify").FastifyReply) => {
    const [dbRes, redisPing] = await Promise.all([
      pool.query<{ role: string }>("SELECT current_user AS role"),
      redis.ping(),
    ]);
    const dbRole = dbRes.rows[0]?.role ?? "unknown";
    if (redisPing !== "PONG") {
      return reply.status(503).send({ status: "not_ready", dbRole, redis: "error" });
    }
    return { status: "ready", service: "customer-api", dbRole, redis: "ok" };
  };

  app.get("/healthz", healthHandler);
  app.get("/api/store/healthz", healthHandler);
  app.get("/readyz", readyHandler);
  app.get("/api/store/readyz", readyHandler);

  await registerCustomerAuthRoutes(app, { env, pool, redis, realm, notifications, rateLimiter });
  await registerCustomerSessionRefreshRoutes(app, { realm, rateLimiter });
  await registerProfilePrivacyRoutes(app, { env, pool, redis, realm, notifications, rateLimiter });
  await registerCatalogRoutes(app, {
    pool,
    rateLimiter,
    storage,
    catalogPerMin: options.rateLimits?.catalogPerMin ?? 120,
    searchPerMin: options.rateLimits?.searchPerMin ?? 60,
  });
  await registerWishlistRoutes(app, { pool, realm });
  await registerCartCheckoutRoutes(app, {
    env,
    pool,
    redis,
    realm,
    paymentGateway,
    notifications,
  });
  await registerOrdersReviewsReturnsRoutes(app, {
    env,
    pool,
    realm,
    storage,
  });
  await registerHelpRoutes(app, {
    pool,
    realm,
    rateLimiter,
    storage,
  });
  await registerCustomerChatAndNotificationRoutes(app, {
    pool,
    redis,
    realm,
    realtimeBroker,
    allowedOrigins,
    rateLimiter,
  });
  await registerCustomerNotificationRoutes(app, { pool, realm });
  await registerCustomerPinResetRoutes(app, {
    env,
    pool,
    realm,
    notifications,
    rateLimiter,
    realtimeBroker,
  });
  await registerStorePaymentMethodsRoutes(app, { pool });

  const close = async () => {
    await app.close();
    await realtimeBroker.close();
    redis.disconnect();
    await pool.end();
  };

  return { app, pool, redis, close };
}
