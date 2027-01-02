import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import {
  CustomerNotificationListQuerySchema,
  CustomerNotificationReadAllSchema,
  CustomerNotificationReadPatchSchema,
  MarkNotificationReadSchema,
} from "@aus/shared/contracts/common";
import { parseOrThrow } from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";
import {
  getCustomerNotificationById,
  listCustomerNotifications,
  markAllCustomerNotificationsRead,
  setCustomerNotificationReadState,
} from "../notifications.js";

export interface CustomerNotificationRoutesDeps {
  pool: Pool;
  realm: CustomerAuthRealm;
}

export async function registerCustomerNotificationRoutes(
  app: FastifyInstance,
  deps: CustomerNotificationRoutesDeps
): Promise<void> {
  // FR-add-C12: Paginated, category-filtered customer notification center feed
  app.get("/api/store/notifications", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const query = parseOrThrow(CustomerNotificationListQuerySchema, req.query ?? {});
    return listCustomerNotifications(deps.pool, user.id, query);
  });

  // FR-add-C12: Single notification lookup with strict customer_id ownership scoping
  app.get<{ Params: { id: string } }>("/api/store/notifications/:id", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const notification = await getCustomerNotificationById(deps.pool, user.id, req.params.id);
    return { notification };
  });

  // FR-add-C12: Toggle read/unread on a single customer-owned notification
  app.patch<{ Params: { id: string } }>("/api/store/notifications/:id/read", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(CustomerNotificationReadPatchSchema, req.body ?? {});
    const result = await setCustomerNotificationReadState(
      deps.pool,
      user.id,
      req.params.id,
      body.isRead
    );
    return { updated: true, ...result };
  });

  // FR-add-C12: Mark all (or single category) customer notifications as read
  app.post("/api/store/notifications/read-all", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(CustomerNotificationReadAllSchema, req.body ?? undefined);
    const result = await markAllCustomerNotificationsRead(deps.pool, user.id, body?.category);
    return { updated: true, ...result };
  });

  // Legacy-compatible read endpoint delegating to commerce.customer_notifications
  app.patch("/api/store/notifications/read", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(MarkNotificationReadSchema, req.body);
    if (body.mode === "single") {
      const result = await setCustomerNotificationReadState(
        deps.pool,
        user.id,
        body.notificationId,
        true
      );
      return { updated: true, ...result };
    }
    const result = await markAllCustomerNotificationsRead(deps.pool, user.id);
    return { updated: true, ...result };
  });
}
