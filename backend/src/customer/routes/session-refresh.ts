import type { FastifyInstance } from "fastify";
import { AppError, summarizeIp, type IRateLimitStoreAdapter } from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";

export interface CustomerSessionRefreshRouteDeps {
  realm: CustomerAuthRealm;
  rateLimiter: IRateLimitStoreAdapter;
}

export async function registerCustomerSessionRefreshRoutes(
  app: FastifyInstance,
  deps: CustomerSessionRefreshRouteDeps
): Promise<void> {
  // FR-add-C10: Authenticated sliding idle session refresh bounded by 24h absolute cap
  app.post("/api/store/auth/session/refresh", async (req, reply) => {
    const ip = summarizeIp(req.ip);
    const rl = await deps.rateLimiter.consume(`rl:cust-sess-refresh:ip:${ip}`, 60, 60);
    if (!rl.allowed) {
      reply.header("Retry-After", String(rl.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many session refresh requests");
    }
    const timing = await deps.realm.refreshCustomerSession(req, reply);
    return reply.status(200).send(timing);
  });
}
