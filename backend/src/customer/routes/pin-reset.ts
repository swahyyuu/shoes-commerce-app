import type { FastifyInstance } from "fastify";
import { AppError, summarizeIp } from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";
import {
  confirmCustomerPinReset,
  requestCustomerPinReset,
  type CustomerPinResetDeps,
} from "../pin-reset.js";

export interface CustomerPinResetRouteDeps extends CustomerPinResetDeps {
  realm: CustomerAuthRealm;
}

export async function registerCustomerPinResetRoutes(
  app: FastifyInstance,
  deps: CustomerPinResetRouteDeps
): Promise<void> {
  // FR-add-C8 Step 1: Verify current password & dispatch 10-min single-use Email OTP
  app.post("/api/store/account/pin/reset/request", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    try {
      const result = await requestCustomerPinReset(deps, user, req.body);
      return reply.status(200).send(result);
    } catch (err) {
      if (
        err instanceof AppError &&
        err.statusCode === 429 &&
        typeof err.details?.retryAfterSeconds === "number"
      ) {
        reply.header("Retry-After", String(err.details.retryAfterSeconds));
      }
      throw err;
    }
  });

  // FR-add-C8 Step 2: Atomically consume single-use Email OTP, update Argon2id PIN, audit & notify
  app.post("/api/store/account/pin/reset/confirm", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    try {
      const result = await confirmCustomerPinReset(
        deps,
        user,
        req.body,
        summarizeIp(req.ip)
      );
      return reply.status(200).send(result);
    } catch (err) {
      if (
        err instanceof AppError &&
        err.statusCode === 429 &&
        typeof err.details?.retryAfterSeconds === "number"
      ) {
        reply.header("Retry-After", String(err.details.retryAfterSeconds));
      }
      throw err;
    }
  });
}
