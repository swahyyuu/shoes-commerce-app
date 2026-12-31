import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply } from "fastify";
import cors from "@fastify/cors";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import {
  AppError,
  createLogger,
  createRedisClient,
  createRolePool,
  EditableDbCourierAdapter,
  getAllowedOpsOrigins,
  LocalDiskStorageAdapter,
  MailpitAndSandboxOtpAdapter,
  RedisPubSubSseAdapter,
  RedisSlidingWindowAdapter,
  type AppEnv,
  type IRealtimeBrokerAdapter,
  type PaymentFetchFn,
  type ShippingFetchFn,
} from "../common/index.js";
import { createStaffAuthRealm } from "./auth-realm.js";
import { registerStaffAuthRoutes } from "./routes/auth.js";
import { registerDashboardAndNotificationRoutes } from "./routes/dashboard-notifications.js";
import { registerProductsRoutes } from "./routes/products.js";
import { registerOrdersRoutes } from "./routes/orders.js";
import { registerOpsCatalogPromosRoutes } from "./routes/ops-catalog-promos.js";
import { registerAnalyticsAndReportRoutes } from "./routes/analytics-reports.js";
import { registerGovernanceAndPiiRoutes } from "./routes/governance-pii.js";
import { registerOpsChatRoutes } from "./routes/chat.js";
import { registerOpsTicketRoutes } from "./routes/tickets.js";
import {
  registerOpsPaymentsRoutes,
  registerPaymentWebhookRoutes,
} from "./routes/payments.js";

export interface BuildAdminDevAppOptions {
  env: AppEnv;
  shippingFetchFn?: ShippingFetchFn;
  paymentFetchFn?: PaymentFetchFn;
}

export interface AdminDevAppInstance {
  app: FastifyInstance;
  pool: Pool;
  analyticsPool: Pool;
  redis: Redis;
  close: () => Promise<void>;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function buildAdminDevApp(
  options: BuildAdminDevAppOptions
): Promise<AdminDevAppInstance> {
  const { env } = options;
  const logger = createLogger({ service: "admin-dev-api" });
  const pool = createRolePool("ops", env);
  const analyticsPool = createRolePool("analytics_ro", env);
  const redis = createRedisClient(env);
  const allowedOrigins = getAllowedOpsOrigins(env);
  const notifications = new MailpitAndSandboxOtpAdapter(env, pool);
  const rateLimiter = new RedisSlidingWindowAdapter(redis);
  const shippingAdapter = new EditableDbCourierAdapter(pool);
  const storage = new LocalDiskStorageAdapter(env.UPLOAD_DIR);
  const realtimeBroker: IRealtimeBrokerAdapter = new RedisPubSubSseAdapter(redis);
  const realm = createStaffAuthRealm(env, pool, redis, notifications);

  const app = Fastify({
    loggerInstance: logger as unknown as FastifyBaseLogger,
    trustProxy: (_address, hop) => hop <= 1,
    bodyLimit: 6 * 1024 * 1024, // Supports up to 5MB Bulk CSV payloads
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

  // Security headers + strict Origin CSRF check on cookie-authenticated mutations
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
    if (statusCode === 413) {
      return reply.status(413).send({
        error: "FILE_TOO_LARGE",
        message: "Uploaded file exceeds the 5 MB maximum size.",
      });
    }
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

  const healthHandler = async () => ({ status: "ok", service: "admin-dev-api" });
  const readyHandler = async (_req: unknown, reply: FastifyReply) => {
    const [dbRes, redisPing] = await Promise.all([
      pool.query<{ role: string }>("SELECT current_user AS role"),
      redis.ping(),
    ]);
    const dbRole = dbRes.rows[0]?.role ?? "unknown";
    if (redisPing !== "PONG" || dbRole !== "aus_ops_db_role") {
      return reply.status(503).send({
        status: "not_ready",
        service: "admin-dev-api",
        dbRole,
        redis: redisPing === "PONG" ? "ok" : "error",
      });
    }
    return { status: "ready", service: "admin-dev-api", dbRole, redis: "ok" };
  };

  app.get("/healthz", healthHandler);
  app.get("/api/ops/healthz", healthHandler);
  app.get("/readyz", readyHandler);
  app.get("/api/ops/readyz", readyHandler);

  await registerStaffAuthRoutes(app, {
    env,
    pool,
    redis,
    realm,
    notifications,
    rateLimiter,
  });
  await registerDashboardAndNotificationRoutes(app, { pool, realm });
  await registerProductsRoutes(app, { pool, realm, storage });
  await registerOrdersRoutes(app, { env, pool, realm, shippingAdapter });
  await registerOpsCatalogPromosRoutes(app, {
    env,
    pool,
    redis,
    realm,
    shippingAdapter,
    shippingFetchFn: options.shippingFetchFn,
    storage,
    notifications,
  });
  await registerAnalyticsAndReportRoutes(app, { pool, analyticsPool, realm });
  await registerGovernanceAndPiiRoutes(app, { env, pool, redis, realm, notifications });
  await registerOpsChatRoutes(app, {
    pool,
    realm,
    realtimeBroker,
    allowedOrigins,
  });
  await registerOpsTicketRoutes(app, {
    env,
    pool,
    realm,
    storage,
  });
  await registerOpsPaymentsRoutes(app, {
    env,
    pool,
    realm,
    paymentFetchFn: options.paymentFetchFn,
  });
  await registerPaymentWebhookRoutes(app, { env, pool });

  const close = async () => {
    await app.close();
    await realtimeBroker.close();
    redis.disconnect();
    await Promise.all([pool.end(), analyticsPool.end()]);
  };

  return { app, pool, analyticsPool, redis, close };
}
