import type { Pool, PoolClient } from "pg";
import type { StaffRole } from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "../common/index.js";

export interface AuditLogWriteInput {
  actorId: string;
  actorRole: StaffRole | "system";
  eventType: string;
  targetType: string;
  targetId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  ipSummary: string;
  reason?: string | null;
}

export async function appendAuditLog(
  db: Pick<Pool, "query"> | Pick<PoolClient, "query">,
  input: AuditLogWriteInput
): Promise<string> {
  const id = `aud_${generateNonSequentialId(18)}`;
  await db.query(
    `INSERT INTO ops.audit_logs (
       id, actor_id, actor_role, event_type, target_type, target_id,
       before_json, after_json, ip_summary, reason
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      id,
      input.actorId,
      input.actorRole,
      input.eventType,
      input.targetType,
      input.targetId,
      input.beforeJson !== undefined ? JSON.stringify(input.beforeJson) : null,
      input.afterJson !== undefined ? JSON.stringify(input.afterJson) : null,
      input.ipSummary,
      input.reason ?? null,
    ]
  );
  return id;
}
