import type { Client, Pool, PoolClient } from "pg";
import {
  CustomerNotificationCategorySchema,
  sanitizeInternalDeepLink,
  type CustomerNotificationCategory,
} from "@aus/shared/contracts/common";
import { formatDateWib } from "@aus/shared/utils/format";
import { generateNonSequentialId } from "./crypto.js";
import { AppError } from "./errors.js";
import {
  RealtimeChannels,
  type IRealtimeBrokerAdapter,
} from "./adapters/realtime-broker.js";

export type DbQueryable = Pool | PoolClient | Client;

export interface CustomerNotificationRow {
  id: string;
  customer_id: string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  deep_link_path: string | null;
  entity_ref: string | null;
  is_read: boolean;
  read_at: Date | null;
  created_at: Date;
}

export interface CustomerNotificationDto {
  id: string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  deepLinkPath: string | null;
  entityRef: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface EmitCustomerNotificationInput {
  customerId: string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  deepLinkPath?: string | null;
  entityRef?: string | null;
}

function sanitizePlainText(value: string, maxLen: number): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function mapCustomerNotificationRow(row: CustomerNotificationRow): CustomerNotificationDto {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    body: row.body,
    deepLinkPath: sanitizeInternalDeepLink(row.deep_link_path),
    entityRef: row.entity_ref,
    isRead: Boolean(row.is_read),
    readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    createdAtWib: formatDateWib(row.created_at, true),
  };
}

/**
 * Emits a plain-text customer notification into commerce.customer_notifications.
 * Shared via common/ so ops transitions (orders/returns/chat), W2 (Reset PIN security alert),
 * and W3 (Auto-Reply chat alert) can emit without crossing customer/ vs admin-dev/ boundaries.
 */
export async function emitCustomerNotification(
  db: DbQueryable,
  input: EmitCustomerNotificationInput,
  realtimeBroker?: IRealtimeBrokerAdapter
): Promise<CustomerNotificationDto> {
  const category = CustomerNotificationCategorySchema.parse(input.category);
  const title = sanitizePlainText(input.title, 160);
  const body = sanitizePlainText(input.body, 1000);
  if (!title || !body) {
    throw new AppError(422, "INVALID_NOTIFICATION", "Notification title and body are required");
  }
  const deepLinkPath = sanitizeInternalDeepLink(input.deepLinkPath ?? null);
  const entityRef = input.entityRef ? input.entityRef.trim().slice(0, 120) : null;
  const id = `cntf_${generateNonSequentialId(16)}`;

  const res = await db.query<CustomerNotificationRow>(
    `INSERT INTO commerce.customer_notifications (
       id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE,NULL)
     RETURNING id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at, created_at`,
    [id, input.customerId, category, title, body, deepLinkPath, entityRef]
  );
  const dto = mapCustomerNotificationRow(res.rows[0]!);

  if (realtimeBroker) {
    await realtimeBroker
      .publish(RealtimeChannels.customerNotifications(input.customerId), {
        type: "notification",
        payload: {
          id: dto.id,
          category: dto.category,
          title: dto.title,
          body: dto.body,
          deepLinkPath: dto.deepLinkPath,
          entityRef: dto.entityRef,
        },
        occurredAt: dto.createdAt,
      })
      .catch(() => undefined);
  }

  return dto;
}
