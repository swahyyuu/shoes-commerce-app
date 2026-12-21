import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { z } from "zod";
import { StaffRoleSchema, type StaffRole } from "@aus/shared/contracts/common";
import { FeeConfigSchema } from "@aus/shared/contracts/checkout";
import {
  PiiBreakGlassGrantSchema,
  PiiBreakGlassRequestSchema,
} from "@aus/shared/contracts/governance";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  AppError,
  decryptPii,
  escapeLike,
  generateNonSequentialId,
  sha256Hex,
  summarizeIp,
  type AppEnv,
  type INotificationDeliveryAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import type { StaffAccountRow, StaffAuthRealm } from "../auth-realm.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";
import { verifyAndConsumeStaffTotp } from "./auth.js";

export interface GovernancePiiDeps {
  env: AppEnv;
  pool: Pool;
  redis: Redis;
  realm: StaffAuthRealm;
  notifications: INotificationDeliveryAdapter;
}

const StaffListQuerySchema = z.object({
  role: StaffRoleSchema.optional(),
  status: z.enum(["pending_verification", "active", "suspended"]).optional(),
  presenceStatus: z.enum(["online", "idle", "offline"]).optional(),
  q: z.string().trim().max(80).optional(),
});

const CreateStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  role: StaffRoleSchema.default("ordinary_admin"),
});

const UpdateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(80).optional(),
    role: StaffRoleSchema.optional(),
    status: z.enum(["active", "suspended"]).optional(),
    resetTotp: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.fullName !== undefined ||
      d.role !== undefined ||
      d.status !== undefined ||
      d.resetTotp !== undefined,
    { message: "At least one field to update is required" }
  );

const AuditListQuerySchema = z.object({
  eventType: z.string().trim().max(80).optional(),
  targetType: z.string().trim().max(80).optional(),
  actorId: z.string().trim().max(64).optional(),
  actorRole: z.enum(["ordinary_admin", "admin_manager", "developer", "system"]).optional(),
  category: z.enum(["all", "admin_accounts"]).default("all"),
  q: z.string().trim().max(80).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).default(1),
});

const FeeUpdateBodySchema = FeeConfigSchema.extend({
  changeReason: z.string().trim().min(5).max(300),
});

const PiiRevokeBodySchema = z.object({
  action: z.literal("revoke"),
  grantId: z.string().min(8).max(64),
});

interface AuditLogRow {
  id: string;
  occurred_at: Date;
  actor_id: string;
  actor_role: string;
  event_type: string;
  target_type: string;
  target_id: string;
  before_json: unknown;
  after_json: unknown;
  ip_summary: string;
  reason: string | null;
}

interface FeeConfigRow {
  id: string;
  tax_enabled: boolean;
  tax_rate_percent: string;
  tax_mode: "exclusive" | "inclusive";
  service_charge_enabled: boolean;
  service_charge_type: "flat_idr" | "percentage";
  service_charge_value: number;
  service_charge_label: string;
  service_charge_taxable: boolean;
  updated_by_staff_id: string | null;
  updated_at: Date;
}

interface PiiGrantRow {
  id: string;
  requested_by_manager_id: string;
  approved_by_developer_id: string | null;
  scope: "single_customer" | "full_directory";
  target_customer_id: string | null;
  reason: string;
  status: "pending" | "active" | "revoked" | "expired" | "rejected";
  granted_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

interface CustomerVaultRow {
  id: string;
  full_name: string;
  email_enc: string;
  email_masked: string;
  phone_enc: string;
  phone_masked: string;
  email_verified: boolean;
  phone_verified: boolean;
  terms_version: string;
  terms_accepted_at: Date;
  theme_preference: string;
  status: string;
  last_active_at: Date;
  created_at: Date;
}

function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid request payload"
    );
  }
  return parsed.data;
}

function formatSafeStaff(row: Pick<
  StaffAccountRow,
  | "id"
  | "full_name"
  | "email"
  | "role"
  | "status"
  | "email_verified"
  | "totp_enabled"
  | "presence_status"
  | "last_seen_at"
  | "created_at"
  | "updated_at"
>) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    status: row.status,
    emailVerified: row.email_verified,
    totpEnabled: row.totp_enabled,
    presenceStatus: row.presence_status,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    lastSeenWib: row.last_seen_at ? formatDateWib(row.last_seen_at, true) : "Never",
    createdAt: new Date(row.created_at).toISOString(),
    createdAtWib: formatDateWib(row.created_at, true),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function formatAuditEntry(r: AuditLogRow) {
  return {
    id: r.id,
    occurredAt: new Date(r.occurred_at).toISOString(),
    occurredAtWib: formatDateWib(r.occurred_at, true),
    actorId: r.actor_id,
    actorRole: r.actor_role,
    eventType: r.event_type,
    targetType: r.target_type,
    targetId: r.target_id,
    before: r.before_json,
    after: r.after_json,
    ipSummary: r.ip_summary,
    reason: r.reason,
  };
}

function formatFeeConfig(row: FeeConfigRow) {
  return {
    id: row.id,
    taxEnabled: row.tax_enabled,
    taxRatePercent: Number(row.tax_rate_percent),
    taxMode: row.tax_mode,
    serviceChargeEnabled: row.service_charge_enabled,
    serviceChargeType: row.service_charge_type,
    serviceChargeValue: row.service_charge_value,
    serviceChargeLabel: row.service_charge_label,
    serviceChargeTaxable: row.service_charge_taxable,
    updatedByStaffId: row.updated_by_staff_id,
    updatedAt: new Date(row.updated_at).toISOString(),
    updatedAtWib: formatDateWib(row.updated_at, true),
  };
}

function formatGrant(g: PiiGrantRow) {
  return {
    id: g.id,
    requestedByManagerId: g.requested_by_manager_id,
    approvedByDeveloperId: g.approved_by_developer_id,
    scope: g.scope,
    targetCustomerId: g.target_customer_id,
    reason: g.reason,
    status: g.status,
    grantedAt: g.granted_at ? new Date(g.granted_at).toISOString() : null,
    grantedAtWib: g.granted_at ? formatDateWib(g.granted_at, true) : null,
    expiresAt: g.expires_at ? new Date(g.expires_at).toISOString() : null,
    expiresAtWib: g.expires_at ? formatDateWib(g.expires_at, true) : null,
    revokedAt: g.revoked_at ? new Date(g.revoked_at).toISOString() : null,
    createdAt: new Date(g.created_at).toISOString(),
    createdAtWib: formatDateWib(g.created_at, true),
  };
}

function safeDecrypt(enc: string, keyHex: string): string {
  try {
    return decryptPii(enc, keyHex);
  } catch {
    return "[decryption-unavailable]";
  }
}

export async function registerGovernanceAndPiiRoutes(
  app: FastifyInstance,
  deps: GovernancePiiDeps
): Promise<void> {
  const requireManagerOrDev = (req: FastifyRequest, reply: FastifyReply) =>
    deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

  const requireDevOnly = (req: FastifyRequest, reply: FastifyReply) =>
    deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["developer"],
    });

  // =========================================================
  // Shared Staff Lifecycle Helpers (/api/ops/staff & /api/ops/dev/admins)
  // =========================================================
  async function handleListStaff(req: FastifyRequest) {
    const query = parseOrThrow(StaffListQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.role) {
      params.push(query.role);
      where.push(`role = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      where.push(`status = $${params.length}`);
    }
    if (query.presenceStatus) {
      params.push(query.presenceStatus);
      where.push(`presence_status = $${params.length}`);
    }
    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(full_name ILIKE $${params.length} ESCAPE '\\' OR email ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const res = await deps.pool.query<StaffAccountRow>(
      `SELECT id, full_name, email, role, status, email_verified, totp_enabled,
              presence_status, last_seen_at, created_at, updated_at
       FROM auth_staff.staff_accounts
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY created_at DESC`,
      params
    );

    return { staff: res.rows.map(formatSafeStaff) };
  }

  async function handleCreateStaff(
    req: FastifyRequest,
    actor: StaffAccountRow,
    restrictToOrdinaryAdmin: boolean
  ) {
    const body = parseOrThrow(CreateStaffSchema, req.body);

    // Role-scope check BEFORE typed confirmation or DB write so privilege escalation always fails 403.
    if (restrictToOrdinaryAdmin && actor.role === "admin_manager" && body.role !== "ordinary_admin") {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager may only create ordinary_admin accounts"
      );
    }

    assertTypedConfirmation(extractTypedConfirmationToken(req), body.email);

    const existing = await deps.pool.query(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [body.email]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "A staff account with this email already exists");
    }

    const prefix =
      body.role === "developer" ? "dev" : body.role === "admin_manager" ? "mgr" : "adm";
    const staffId = `stf_${prefix}_${generateNonSequentialId(16)}`;
    const rawOnboardToken = generateNonSequentialId(32);

    const client = await deps.pool.connect();
    let created: StaffAccountRow;
    try {
      await client.query("BEGIN");
      const ins = await client.query<StaffAccountRow>(
        `INSERT INTO auth_staff.staff_accounts (
           id, full_name, email, role, status, email_verified, totp_enabled,
           presence_status, created_by_staff_id
         ) VALUES ($1,$2,$3,$4,'pending_verification',FALSE,FALSE,'offline',$5)
         RETURNING id, full_name, email, role, status, email_verified, totp_enabled,
                   presence_status, last_seen_at, created_at, updated_at`,
        [staffId, body.fullName, body.email, body.role, actor.id]
      );
      created = ins.rows[0]!;

      await client.query(
        `INSERT INTO auth_staff.onboarding_tokens (id, staff_id, token_hash, expires_at)
         VALUES ($1,$2,$3,NOW() + INTERVAL '24 hours')`,
        [`onb_${generateNonSequentialId(16)}`, staffId, sha256Hex(rawOnboardToken)]
      );

      await appendAuditLog(client, {
        actorId: actor.id,
        actorRole: actor.role,
        eventType: "ACCOUNT_CREATED",
        targetType: "staff_account",
        targetId: staffId,
        beforeJson: null,
        afterJson: {
          email: created.email,
          fullName: created.full_name,
          role: created.role,
          status: created.status,
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const baseOpsOrigin = deps.env.CORS_ORIGIN_OPS.split(",")[0]?.trim() || "http://ops.localhost:8080";
    await deps.notifications.sendEmail({
      to: created.email,
      subject: "Verify your Alpha Universal Sneakers staff account",
      text: `Hello ${created.full_name},\n\nYour ${created.role} account has been created. Verify within 24 hours:\n${baseOpsOrigin}/admin/verify?token=${rawOnboardToken}\n`,
    });

    return formatSafeStaff(created);
  }

  async function handleUpdateStaff(
    req: FastifyRequest,
    actor: StaffAccountRow,
    staffId: string,
    restrictToOrdinaryAdmin: boolean
  ) {
    const targetRes = await deps.pool.query<StaffAccountRow>(
      `SELECT id, full_name, email, role, status, email_verified, totp_enabled,
              presence_status, last_seen_at, created_at, updated_at
       FROM auth_staff.staff_accounts
       WHERE id = $1 LIMIT 1`,
      [staffId]
    );
    const target = targetRes.rows[0];
    if (!target) {
      throw new AppError(404, "STAFF_NOT_FOUND", "Staff account not found");
    }

    // Strict peer/developer protection for Admin Manager: 403 BEFORE typed token check or any write.
    if (restrictToOrdinaryAdmin && actor.role === "admin_manager" && target.role !== "ordinary_admin") {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager may only modify ordinary_admin accounts"
      );
    }

    const body = parseOrThrow(UpdateStaffSchema, req.body);

    if (
      restrictToOrdinaryAdmin &&
      actor.role === "admin_manager" &&
      body.role !== undefined &&
      body.role !== "ordinary_admin"
    ) {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager cannot elevate accounts beyond ordinary_admin"
      );
    }

    assertTypedConfirmation(extractTypedConfirmationToken(req), target.email);

    const nextFullName = body.fullName ?? target.full_name;
    const nextRole: StaffRole = body.role ?? target.role;
    const nextStatus = body.status ?? target.status;

    const client = await deps.pool.connect();
    let updated: StaffAccountRow;
    try {
      await client.query("BEGIN");
      const upd = await client.query<StaffAccountRow>(
        `UPDATE auth_staff.staff_accounts
         SET full_name = $2,
             role = $3,
             status = $4,
             presence_status = CASE WHEN $4 = 'suspended' THEN 'offline' ELSE presence_status END,
             totp_enabled = CASE WHEN $5::boolean THEN FALSE ELSE totp_enabled END,
             totp_secret_enc = CASE WHEN $5::boolean THEN NULL ELSE totp_secret_enc END,
             last_totp_step = CASE WHEN $5::boolean THEN NULL ELSE last_totp_step END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, full_name, email, role, status, email_verified, totp_enabled,
                   presence_status, last_seen_at, created_at, updated_at`,
        [target.id, nextFullName, nextRole, nextStatus, Boolean(body.resetTotp)]
      );
      updated = upd.rows[0]!;

      if (body.status === "suspended" || body.resetTotp) {
        await client.query(
          `UPDATE auth_staff.staff_sessions
           SET revoked_at = NOW(), revoked_reason = $2
           WHERE staff_id = $1 AND revoked_at IS NULL`,
          [target.id, body.status === "suspended" ? "account_suspended" : "totp_reset"]
        );
      }
      if (body.resetTotp) {
        await client.query(
          "UPDATE auth_staff.totp_backup_codes SET used_at = NOW() WHERE staff_id = $1 AND used_at IS NULL",
          [target.id]
        );
      }

      const eventType =
        body.status === "suspended"
          ? "ACCOUNT_SUSPENDED"
          : body.status === "active" && target.status === "suspended"
            ? "ACCOUNT_REACTIVATED"
            : body.resetTotp
              ? "ACCOUNT_TOTP_RESET"
              : "ACCOUNT_UPDATED";

      await appendAuditLog(client, {
        actorId: actor.id,
        actorRole: actor.role,
        eventType,
        targetType: "staff_account",
        targetId: target.id,
        beforeJson: {
          fullName: target.full_name,
          role: target.role,
          status: target.status,
          totpEnabled: target.totp_enabled,
        },
        afterJson: {
          fullName: updated.full_name,
          role: updated.role,
          status: updated.status,
          totpEnabled: updated.totp_enabled,
          resetTotp: Boolean(body.resetTotp),
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return formatSafeStaff(updated);
  }

  // =========================================================
  // Manager Staff Governance & Scoped Audits (403 for ordinary_admin)
  // =========================================================
  app.get("/api/ops/staff", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    return handleListStaff(req);
  });

  app.post("/api/ops/staff", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const created = await handleCreateStaff(req, staff, true);
    return reply.status(201).send({ staff: created });
  });

  app.patch<{ Params: { staffId: string } }>("/api/ops/staff/:staffId", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const updated = await handleUpdateStaff(req, staff, req.params.staffId, true);
    return { staff: updated };
  });

  async function queryAuditLogs(
    baseCondition: string,
    query: z.infer<typeof AuditListQuerySchema>
  ) {
    const params: unknown[] = [];
    const conditions: string[] = [baseCondition];

    if (query.eventType) {
      params.push(query.eventType);
      conditions.push(`event_type = $${params.length}`);
    }
    if (query.targetType) {
      params.push(query.targetType);
      conditions.push(`target_type = $${params.length}`);
    }
    if (query.actorId) {
      params.push(query.actorId);
      conditions.push(`actor_id = $${params.length}`);
    }
    if (query.actorRole) {
      params.push(query.actorRole);
      conditions.push(`actor_role = $${params.length}`);
    }
    if (query.category === "admin_accounts") {
      conditions.push("target_type = 'staff_account'");
    }
    if (query.startDate) {
      params.push(`${query.startDate}T00:00:00+07:00`);
      conditions.push(`occurred_at >= $${params.length}::timestamptz`);
    }
    if (query.endDate) {
      params.push(`${query.endDate}T23:59:59.999+07:00`);
      conditions.push(`occurred_at <= $${params.length}::timestamptz`);
    }
    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      conditions.push(
        `(event_type ILIKE $${params.length} ESCAPE '\\' OR target_id ILIKE $${params.length} ESCAPE '\\' OR COALESCE(reason, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const offset = (query.page - 1) * query.limit;
    params.push(query.limit, offset);

    const res = await deps.pool.query<AuditLogRow>(
      `SELECT id, occurred_at, actor_id, actor_role, event_type, target_type, target_id,
              before_json, after_json, ip_summary, reason
       FROM ops.audit_logs
       WHERE ${conditions.join(" AND ")}
       ORDER BY occurred_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    return {
      page: query.page,
      limit: query.limit,
      entries: res.rows.map(formatAuditEntry),
    };
  }

  app.get("/api/ops/audit/orders", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const query = parseOrThrow(AuditListQuerySchema, req.query ?? {});
    // ORDER_PII_VIEWED stays strictly in the Developer-only full audit trail (FR-20).
    return queryAuditLogs(
      "target_type IN ('order','return_exchange') AND event_type <> 'ORDER_PII_VIEWED'",
      query
    );
  });

  app.get("/api/ops/audit/products", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const query = parseOrThrow(AuditListQuerySchema, req.query ?? {});
    return queryAuditLogs(
      "(target_type IN ('product','variant','csv_import','product_csv_import') OR event_type LIKE 'PRODUCT_%' OR event_type LIKE 'CSV_IMPORT_%')",
      query
    );
  });

  // =========================================================
  // Developer-Only Routes (403 for ordinary_admin & admin_manager)
  // =========================================================
  app.get("/api/ops/dev/admins", async (req, reply) => {
    await requireDevOnly(req, reply);
    return handleListStaff(req);
  });

  app.post("/api/ops/dev/admins", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const created = await handleCreateStaff(req, staff, false);
    return reply.status(201).send({ staff: created });
  });

  app.patch<{ Params: { staffId: string } }>("/api/ops/dev/admins/:staffId", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const updated = await handleUpdateStaff(req, staff, req.params.staffId, false);
    return { staff: updated };
  });

  app.get("/api/ops/dev/fees", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await deps.pool.query<FeeConfigRow>(
      "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config' LIMIT 1"
    );
    if (!res.rows[0]) {
      throw new AppError(404, "FEE_CONFIG_NOT_FOUND", "Active fee configuration not found");
    }
    return { feeConfig: formatFeeConfig(res.rows[0]) };
  });

  app.patch("/api/ops/dev/fees", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "CONFIRM-FEES");
    const body = parseOrThrow(FeeUpdateBodySchema, req.body);

    const client = await deps.pool.connect();
    let before: FeeConfigRow | undefined;
    let updated: FeeConfigRow;
    try {
      await client.query("BEGIN");
      const beforeRes = await client.query<FeeConfigRow>(
        "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config' FOR UPDATE"
      );
      before = beforeRes.rows[0];
      if (!before) {
        throw new AppError(404, "FEE_CONFIG_NOT_FOUND", "Active fee configuration not found");
      }

      const updRes = await client.query<FeeConfigRow>(
        `UPDATE ops.fee_configurations
         SET tax_enabled = $1,
             tax_rate_percent = $2,
             tax_mode = $3,
             service_charge_enabled = $4,
             service_charge_type = $5,
             service_charge_value = $6,
             service_charge_label = $7,
             service_charge_taxable = $8,
             updated_by_staff_id = $9,
             updated_at = NOW()
         WHERE id = 'active_fee_config'
         RETURNING *`,
        [
          body.taxEnabled,
          body.taxRatePercent,
          body.taxMode,
          body.serviceChargeEnabled,
          body.serviceChargeType,
          body.serviceChargeValue,
          body.serviceChargeLabel,
          body.serviceChargeTaxable,
          staff.id,
        ]
      );
      updated = updRes.rows[0]!;

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "FEE_CONFIG_UPDATED",
        targetType: "fee_config",
        targetId: "active_fee_config",
        beforeJson: formatFeeConfig(before),
        afterJson: formatFeeConfig(updated),
        ipSummary: summarizeIp(req.ip),
        reason: body.changeReason,
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await deps.notifications.sendEmail({
      to: staff.email,
      subject: "Security Alert: Platform Fee Configuration Updated",
      text: `Tax/Service Charge updated by ${staff.full_name} at ${formatDateWib(new Date(), true)}. Reason: ${body.changeReason}`,
    });

    return { feeConfig: formatFeeConfig(updated) };
  });

  app.get("/api/ops/dev/audit", async (req, reply) => {
    await requireDevOnly(req, reply);
    const query = parseOrThrow(AuditListQuerySchema, req.query ?? {});
    return queryAuditLogs("TRUE", query);
  });

  const denyAuditMutation = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireDevOnly(req, reply);
    reply.header("Allow", "GET");
    throw new AppError(405, "METHOD_NOT_ALLOWED", "Audit logs are strictly append-only");
  };
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/audit",
    handler: denyAuditMutation,
  });
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/audit/*",
    handler: denyAuditMutation,
  });

  // =========================================================
  // Read-Only Customer PII Vault & 3-Step Triple Confirmation (FR-24)
  // =========================================================
  async function findActiveManagerGrant(managerId: string): Promise<PiiGrantRow | null> {
    const res = await deps.pool.query<PiiGrantRow>(
      `SELECT * FROM ops.pii_breakglass_grants
       WHERE requested_by_manager_id = $1
         AND status = 'active'
         AND revoked_at IS NULL
         AND expires_at > NOW()
       ORDER BY granted_at DESC
       LIMIT 1`,
      [managerId]
    );
    return res.rows[0] ?? null;
  }

  function formatCustomerSummary(c: CustomerVaultRow, keyHex: string) {
    return {
      id: c.id,
      fullName: c.full_name,
      email: safeDecrypt(c.email_enc, keyHex),
      emailMasked: c.email_masked,
      phone: safeDecrypt(c.phone_enc, keyHex),
      phoneMasked: c.phone_masked,
      emailVerified: c.email_verified,
      phoneVerified: c.phone_verified,
      termsVersion: c.terms_version,
      termsAcceptedAtWib: formatDateWib(c.terms_accepted_at, true),
      themePreference: c.theme_preference,
      status: c.status,
      lastActiveAt: new Date(c.last_active_at).toISOString(),
      lastActiveAtWib: formatDateWib(c.last_active_at, true),
      createdAtWib: formatDateWib(c.created_at, true),
    };
  }

  const denyCustomerPiiMutation = async (req: FastifyRequest, reply: FastifyReply) => {
    // Unauthorized role (ordinary_admin) receives 403 prior to method check; dev/manager receive 405.
    await requireManagerOrDev(req, reply);
    reply.header("Allow", "GET");
    throw new AppError(
      405,
      "METHOD_NOT_ALLOWED",
      "Customer PII Vault is strictly read-only; mutations are forbidden"
    );
  };
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/customers",
    handler: denyCustomerPiiMutation,
  });
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/customers/*",
    handler: denyCustomerPiiMutation,
  });

  app.get("/api/ops/dev/customers", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    let scopedCustomerId: string | null = null;
    let grantId: string | null = null;

    if (staff.role === "admin_manager") {
      const grant = await findActiveManagerGrant(staff.id);
      if (!grant) {
        throw new AppError(
          403,
          "PII_ACCESS_REQUIRED",
          "Active Developer break-glass grant is required to view Customer PII"
        );
      }
      grantId = grant.id;
      if (grant.scope === "single_customer") {
        scopedCustomerId = grant.target_customer_id;
        if (!scopedCustomerId) {
          throw new AppError(403, "PII_SCOPE_DENIED", "Invalid single-customer grant scope");
        }
      }
    }

    const res = scopedCustomerId
      ? await deps.pool.query<CustomerVaultRow>(
          `SELECT id, full_name, email_enc, email_masked, phone_enc, phone_masked,
                  email_verified, phone_verified, terms_version, terms_accepted_at,
                  theme_preference, status, last_active_at, created_at
           FROM auth_customer.users
           WHERE id = $1
           LIMIT 1`,
          [scopedCustomerId]
        )
      : await deps.pool.query<CustomerVaultRow>(
          `SELECT id, full_name, email_enc, email_masked, phone_enc, phone_masked,
                  email_verified, phone_verified, terms_version, terms_accepted_at,
                  theme_preference, status, last_active_at, created_at
           FROM auth_customer.users
           ORDER BY created_at DESC
           LIMIT 100`
        );

    if (res.rows.length > 0 && (staff.role === "admin_manager" || staff.role === "developer")) {
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_RECORD_VIEWED",
        targetType: "customer_pii",
        targetId: scopedCustomerId ?? grantId ?? "directory",
        afterJson: { view: "list", grantId, count: res.rows.length },
        ipSummary: summarizeIp(req.ip),
      });
    }

    return {
      readOnly: true,
      scopedGrantId: grantId,
      customers: res.rows.map((c) => formatCustomerSummary(c, deps.env.PII_ENCRYPTION_KEY_HEX)),
    };
  });

  app.get<{ Params: { customerId: string } }>(
    "/api/ops/dev/customers/:customerId",
    async (req, reply) => {
      const { staff } = await requireManagerOrDev(req, reply);
      const { customerId } = req.params;
      let grantId: string | null = null;

      if (staff.role === "admin_manager") {
        const grant = await findActiveManagerGrant(staff.id);
        if (!grant) {
          throw new AppError(
            403,
            "PII_ACCESS_REQUIRED",
            "Active Developer break-glass grant is required to view Customer PII"
          );
        }
        grantId = grant.id;
        if (grant.scope === "single_customer" && grant.target_customer_id !== customerId) {
          throw new AppError(
            403,
            "PII_SCOPE_DENIED",
            "Active single_customer grant does not permit viewing this customer"
          );
        }
      }

      const [custRes, addrRes, sessRes, ordersRes] = await Promise.all([
        deps.pool.query<CustomerVaultRow>(
          `SELECT id, full_name, email_enc, email_masked, phone_enc, phone_masked,
                  email_verified, phone_verified, terms_version, terms_accepted_at,
                  theme_preference, status, last_active_at, created_at
           FROM auth_customer.users
           WHERE id = $1 LIMIT 1`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          label: string;
          recipient_name_enc: string;
          recipient_phone_enc: string;
          province: string;
          city: string;
          district: string;
          postal_code: string;
          street_address_enc: string;
          latitude_enc: string;
          longitude_enc: string;
          is_default: boolean;
        }>(
          `SELECT id, label, recipient_name_enc, recipient_phone_enc, province, city, district,
                  postal_code, street_address_enc, latitude_enc, longitude_enc, is_default
           FROM commerce.customer_addresses
           WHERE user_id = $1
           ORDER BY is_default DESC, created_at DESC`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          device_label: string;
          ip_summary: string;
          last_active_at: Date;
          revoked_at: Date | null;
          created_at: Date;
        }>(
          `SELECT id, device_label, ip_summary, last_active_at, revoked_at, created_at
           FROM auth_customer.sessions
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          order_token: string;
          lookup_code: string;
          status: string;
          total_payment_idr: string;
          created_at: Date;
        }>(
          `SELECT id, order_token, lookup_code, status, total_payment_idr::text, created_at
           FROM commerce.orders
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [customerId]
        ),
      ]);

      const cust = custRes.rows[0];
      if (!cust) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer record not found");
      }

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_RECORD_VIEWED",
        targetType: "customer_pii",
        targetId: cust.id,
        afterJson: { view: "detail", grantId },
        ipSummary: summarizeIp(req.ip),
      });

      const keyHex = deps.env.PII_ENCRYPTION_KEY_HEX;
      return {
        readOnly: true,
        customer: {
          ...formatCustomerSummary(cust, keyHex),
          addresses: addrRes.rows.map((a) => ({
            id: a.id,
            label: a.label,
            recipientName: safeDecrypt(a.recipient_name_enc, keyHex),
            recipientPhone: safeDecrypt(a.recipient_phone_enc, keyHex),
            province: a.province,
            city: a.city,
            district: a.district,
            postalCode: a.postal_code,
            streetAddress: safeDecrypt(a.street_address_enc, keyHex),
            latitude: Number(safeDecrypt(a.latitude_enc, keyHex)),
            longitude: Number(safeDecrypt(a.longitude_enc, keyHex)),
            isDefault: a.is_default,
          })),
          recentSessions: sessRes.rows.map((s) => ({
            id: s.id,
            deviceLabel: s.device_label,
            ipSummary: s.ip_summary,
            lastActiveAtWib: formatDateWib(s.last_active_at, true),
            revoked: Boolean(s.revoked_at),
            createdAtWib: formatDateWib(s.created_at, true),
          })),
          recentOrders: ordersRes.rows.map((o) => ({
            id: o.id,
            orderToken: o.order_token,
            lookupCode: o.lookup_code,
            status: o.status,
            totalPaymentIdr: Number(o.total_payment_idr),
            createdAtWib: formatDateWib(o.created_at, true),
          })),
        },
      };
    }
  );

  // Break-glass request & grant lifecycle
  app.post("/api/ops/pii/request", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager"],
    });
    const body = parseOrThrow(PiiBreakGlassRequestSchema, req.body);

    if (body.scope === "single_customer" && body.targetCustomerId) {
      const exists = await deps.pool.query(
        "SELECT id FROM auth_customer.users WHERE id = $1 LIMIT 1",
        [body.targetCustomerId]
      );
      if (!exists.rowCount) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Target customer not found");
      }
    }

    const grantId = `pii_${generateNonSequentialId(18)}`;
    const ins = await deps.pool.query<PiiGrantRow>(
      `INSERT INTO ops.pii_breakglass_grants (
         id, requested_by_manager_id, scope, target_customer_id, reason, status
       ) VALUES ($1,$2,$3,$4,$5,'pending')
       RETURNING *`,
      [
        grantId,
        staff.id,
        body.scope,
        body.scope === "single_customer" ? body.targetCustomerId! : null,
        body.reason,
      ]
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_REQUESTED",
      targetType: "pii_grant",
      targetId: grantId,
      afterJson: {
        scope: body.scope,
        targetCustomerId: body.targetCustomerId ?? null,
        durationMinutes: body.durationMinutes,
      },
      ipSummary: summarizeIp(req.ip),
      reason: body.reason,
    });

    await deps.pool.query(
      `INSERT INTO commerce.notifications (id, recipient_type, recipient_id, event_type, title, body, link_path)
       VALUES ($1,'staff','role:developer','PII_ACCESS_REQUESTED',$2,$3,'/dev/customers')`,
      [
        `ntf_${generateNonSequentialId(18)}`,
        "PII Break-Glass Access Requested",
        `${staff.full_name} requested ${body.scope} read-only PII access (${body.durationMinutes}m).`,
      ]
    );

    return reply.status(201).send({ grant: formatGrant(ins.rows[0]!) });
  });

  app.get("/api/ops/pii/grants", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const res =
      staff.role === "developer"
        ? await deps.pool.query<PiiGrantRow>(
            "SELECT * FROM ops.pii_breakglass_grants ORDER BY created_at DESC LIMIT 50"
          )
        : await deps.pool.query<PiiGrantRow>(
            `SELECT * FROM ops.pii_breakglass_grants
             WHERE requested_by_manager_id = $1
             ORDER BY created_at DESC LIMIT 50`,
            [staff.id]
          );
    return { grants: res.rows.map(formatGrant) };
  });

  app.get("/api/ops/dev/pii/grants", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await deps.pool.query<PiiGrantRow>(
      "SELECT * FROM ops.pii_breakglass_grants ORDER BY created_at DESC LIMIT 100"
    );
    return { grants: res.rows.map(formatGrant) };
  });

  async function revokePiiGrant(req: FastifyRequest, actor: StaffAccountRow, grantId: string) {
    const res = await deps.pool.query<PiiGrantRow>(
      `UPDATE ops.pii_breakglass_grants
       SET status = 'revoked', revoked_at = NOW()
       WHERE id = $1 AND status IN ('pending','active')
       RETURNING *`,
      [grantId]
    );
    const revoked = res.rows[0];
    if (!revoked) {
      throw new AppError(404, "GRANT_NOT_FOUND", "Active or pending PII grant not found");
    }

    await appendAuditLog(deps.pool, {
      actorId: actor.id,
      actorRole: actor.role,
      eventType: "PII_ACCESS_REVOKED",
      targetType: "pii_grant",
      targetId: revoked.id,
      afterJson: { status: "revoked", scope: revoked.scope },
      ipSummary: summarizeIp(req.ip),
    });

    await deps.notifications.sendEmail({
      to: actor.email,
      subject: "Security Alert: PII Break-Glass Grant Revoked",
      text: `PII grant ${revoked.id} (${revoked.scope}) was revoked by ${actor.full_name} at ${formatDateWib(new Date(), true)}.`,
    });

    return { grant: formatGrant(revoked) };
  }

  app.post("/api/ops/dev/pii/toggle", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const rawBody = req.body as Record<string, unknown> | undefined;

    if (rawBody?.action === "revoke") {
      const parsedRevoke = parseOrThrow(PiiRevokeBodySchema, rawBody);
      return revokePiiGrant(req, staff, parsedRevoke.grantId);
    }

    // Step 2 gate BEFORE TOTP consumption so a wrong/missing token returns 422 without burning a TOTP step.
    assertTypedConfirmation(extractTypedConfirmationToken(req), "GRANT-PII-ACCESS");

    const parsed = parseOrThrow(PiiBreakGlassGrantSchema, rawBody);
    const grantRes = await deps.pool.query<PiiGrantRow>(
      "SELECT * FROM ops.pii_breakglass_grants WHERE id = $1 LIMIT 1",
      [parsed.grantId]
    );
    const existing = grantRes.rows[0];
    if (!existing) {
      throw new AppError(404, "GRANT_NOT_FOUND", "PII access request not found");
    }
    if (existing.status !== "pending") {
      throw new AppError(409, "GRANT_NOT_PENDING", `Grant cannot be activated from status ${existing.status}`);
    }
    if (existing.scope !== parsed.scope) {
      throw new AppError(422, "SCOPE_MISMATCH", "Grant scope does not match requested scope");
    }
    if (existing.scope === "single_customer" && !existing.target_customer_id) {
      throw new AppError(422, "TARGET_CUSTOMER_REQUIRED", "single_customer grant requires targetCustomerId");
    }

    // Step 3 gate: fresh unused live 6-digit TOTP with Redis 30s replay block (409 REPLAYED_TOTP).
    await verifyAndConsumeStaffTotp(deps, staff, parsed.totpCode);

    const upd = await deps.pool.query<PiiGrantRow>(
      `UPDATE ops.pii_breakglass_grants
       SET status = 'active',
           approved_by_developer_id = $2,
           granted_at = NOW(),
           expires_at = NOW() + make_interval(mins => $3::int)
       WHERE id = $1
       RETURNING *`,
      [existing.id, staff.id, parsed.durationMinutes]
    );
    const active = upd.rows[0]!;

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_GRANTED",
      targetType: "pii_grant",
      targetId: active.id,
      afterJson: {
        status: "active",
        scope: active.scope,
        targetCustomerId: active.target_customer_id,
        durationMinutes: parsed.durationMinutes,
        expiresAt: active.expires_at ? new Date(active.expires_at).toISOString() : null,
      },
      ipSummary: summarizeIp(req.ip),
    });

    await deps.notifications.sendEmail({
      to: staff.email,
      subject: "Security Alert: PII Break-Glass Grant Activated",
      text: `PII grant ${active.id} (${active.scope}, ${parsed.durationMinutes}m) activated by ${staff.full_name} at ${formatDateWib(new Date(), true)}.`,
    });

    return { grant: formatGrant(active) };
  });

  app.post<{ Params: { grantId: string } }>(
    "/api/ops/dev/pii/grants/:grantId/revoke",
    async (req, reply) => {
      const { staff } = await requireDevOnly(req, reply);
      return revokePiiGrant(req, staff, req.params.grantId);
    }
  );
}
