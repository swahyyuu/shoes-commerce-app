import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { SEED_CUSTOMER_PERSONAS, SEED_STAFF_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  parseEnv,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";

const WORKTREE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
);
const ENV_FILE = path.join(WORKTREE_ROOT, ".env");

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(input: string): Buffer {
  const clean = input.replace(/=+$/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid Base32 char: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotp(secretBase32: string, stepOffset = 0): string {
  const step = Math.floor(Date.now() / 30_000) + stepOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeBase32(secretBase32)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function loadTestEnv(): AppEnv {
  if (!process.env.DATABASE_URL_MIGRATOR && fs.existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
  return parseEnv(process.env);
}

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const arr = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = arr.find((c) => c.trim().startsWith("aus_staff."));
  return found ? (found.split(";")[0] ?? "") : "";
}

async function resetRedisAuthKeys(redis: Redis) {
  const keys = [...(await redis.keys("rl:*")), ...(await redis.keys("totp:*"))];
  if (keys.length > 0) await redis.del(...keys);
}

describe("admin-dev-api 5-role governance, fees, read-only PII vault & triple-confirm break-glass (US-021)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";

  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const sari = SEED_CUSTOMER_PERSONAS[1]!;
  const devPersona = SEED_STAFF_PERSONAS.find((s) => s.role === "developer")!;
  const managerPersona = SEED_STAFF_PERSONAS.find((s) => s.role === "admin_manager")!;

  const createdStaffIds: string[] = [];
  const createdGrantIds: string[] = [];
  let savedFeeConfig: Record<string, unknown> | null = null;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const feeRes = await migrator.query("SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config'");
    savedFeeConfig = feeRes.rows[0] ?? null;

    ctx = await buildAdminDevApp({ env });

    const loginWithTotp = async (email: string, password: string, stepOffset = 0) => {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, stepOffset) },
      });
      expect(res.statusCode).toBe(200);
      return extractCookiePair(res.headers["set-cookie"]);
    };

    // Developer logs in with step -1 so step 0 stays fresh and unused for Triple-Confirmation TOTP check
    staffCookie = await loginWithTotp(STAFF1_EMAIL, STAFF1_PASS, 0);
    managerCookie = await loginWithTotp(MANAGER_EMAIL, MANAGER_PASS, 0);
    devCookie = await loginWithTotp(DEV_EMAIL, DEV_PASS, -1);
  });

  afterAll(async () => {
    await ctx?.close();
    if (migrator) {
      if (savedFeeConfig) {
        await migrator.query(
          `UPDATE ops.fee_configurations
           SET tax_enabled = $1,
               tax_rate_percent = $2,
               tax_mode = $3,
               service_charge_enabled = $4,
               service_charge_type = $5,
               service_charge_value = $6,
               service_charge_label = $7,
               service_charge_taxable = $8,
               updated_by_staff_id = $9
           WHERE id = 'active_fee_config'`,
          [
            savedFeeConfig.tax_enabled,
            savedFeeConfig.tax_rate_percent,
            savedFeeConfig.tax_mode,
            savedFeeConfig.service_charge_enabled,
            savedFeeConfig.service_charge_type,
            savedFeeConfig.service_charge_value,
            savedFeeConfig.service_charge_label,
            savedFeeConfig.service_charge_taxable,
            savedFeeConfig.updated_by_staff_id,
          ]
        );
      }
      if (createdGrantIds.length > 0) {
        await migrator.query("DELETE FROM ops.pii_breakglass_grants WHERE id = ANY($1::text[])", [
          createdGrantIds,
        ]);
      }
      if (createdStaffIds.length > 0) {
        await migrator.query("DELETE FROM auth_staff.onboarding_tokens WHERE staff_id = ANY($1::text[])", [
          createdStaffIds,
        ]);
        await migrator.query("DELETE FROM auth_staff.totp_backup_codes WHERE staff_id = ANY($1::text[])", [
          createdStaffIds,
        ]);
        await migrator.query("DELETE FROM auth_staff.staff_sessions WHERE staff_id = ANY($1::text[])", [
          createdStaffIds,
        ]);
        await migrator.query("DELETE FROM auth_staff.staff_accounts WHERE id = ANY($1::text[])", [
          createdStaffIds,
        ]);
      }
      await migrator.query("DELETE FROM auth_staff.staff_sessions");
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      await migrator.end();
    }
    if (redis) {
      await resetRedisAuthKeys(redis);
      redis.disconnect();
    }
  });

  it("blocks ordinary_admin with 403 on all /staff, /audit, /dev/*, and /pii/* routes", async () => {
    const routes: Array<{ method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; url: string; payload?: object }> = [
      { method: "GET", url: "/api/ops/staff" },
      { method: "POST", url: "/api/ops/staff", payload: { fullName: "Test", email: "x@aus.local", role: "ordinary_admin", typedConfirmationToken: "x@aus.local" } },
      { method: "GET", url: "/api/ops/audit/orders" },
      { method: "GET", url: "/api/ops/audit/products" },
      { method: "GET", url: "/api/ops/dev/admins" },
      { method: "GET", url: "/api/ops/dev/fees" },
      { method: "PATCH", url: "/api/ops/dev/fees", payload: {} },
      { method: "GET", url: "/api/ops/dev/audit" },
      { method: "GET", url: "/api/ops/dev/customers" },
      { method: "GET", url: `/api/ops/dev/customers/${budi.id}` },
      { method: "POST", url: `/api/ops/dev/customers/${budi.id}`, payload: {} },
      { method: "PATCH", url: `/api/ops/dev/customers/${budi.id}`, payload: {} },
      { method: "POST", url: "/api/ops/pii/request", payload: {} },
      { method: "POST", url: "/api/ops/dev/pii/toggle", payload: {} },
    ];

    for (const r of routes) {
      const res = await ctx.app.inject({
        method: r.method,
        url: r.url,
        headers: { cookie: staffCookie },
        ...(r.payload ? { payload: r.payload } : {}),
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it("enforces manager /staff ordinary_admin-only scoping (403 on peer/developer targets with zero writes) and typed confirmation (422)", async () => {
    const newStaffEmail = `ops-${generateNonSequentialId(16).slice(0, 6).toLowerCase()}@aus.local`;

    // Manager targeting developer or admin_manager on POST /api/ops/staff -> 403, zero DB rows
    const createPeerMgr = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Rogue Manager",
        email: `rogue-${generateNonSequentialId(16).slice(0, 6).toLowerCase()}@aus.local`,
        role: "admin_manager",
        typedConfirmationToken: "whatever@aus.local",
      },
    });
    expect(createPeerMgr.statusCode).toBe(403);

    const createDev = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Rogue Dev",
        email: `roguedev-${generateNonSequentialId(16).slice(0, 6).toLowerCase()}@aus.local`,
        role: "developer",
        typedConfirmationToken: "roguedev@aus.local",
      },
    });
    expect(createDev.statusCode).toBe(403);

    // Manager attempting to mutate peer admin_manager or developer -> 403, zero audit rows
    const beforeAuditCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE target_id IN ($1, $2)",
      [managerPersona.id, devPersona.id]
    );
    const patchPeer = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/staff/${managerPersona.id}`,
      headers: { cookie: managerCookie },
      payload: { status: "suspended", typedConfirmationToken: managerPersona.email },
    });
    expect(patchPeer.statusCode).toBe(403);

    const patchDev = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/staff/${devPersona.id}`,
      headers: { cookie: managerCookie },
      payload: { status: "suspended", typedConfirmationToken: devPersona.email },
    });
    expect(patchDev.statusCode).toBe(403);

    const afterAuditCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE target_id IN ($1, $2)",
      [managerPersona.id, devPersona.id]
    );
    expect(afterAuditCount.rows[0]!.count).toBe(beforeAuditCount.rows[0]!.count);

    // Missing/wrong typedConfirmationToken -> 422
    const badToken = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "New Ordinary Staff",
        email: newStaffEmail,
        role: "ordinary_admin",
        typedConfirmationToken: "wrong@aus.local",
      },
    });
    expect(badToken.statusCode).toBe(422);

    // Valid creation succeeds (201) and appends ACCOUNT_CREATED
    const createOk = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "New Ordinary Staff",
        email: newStaffEmail,
        role: "ordinary_admin",
        typedConfirmationToken: newStaffEmail,
      },
    });
    expect(createOk.statusCode).toBe(201);
    const created = createOk.json() as { staff: { id: string; email: string; role: string; status: string } };
    createdStaffIds.push(created.staff.id);
    expect(created.staff.role).toBe("ordinary_admin");
    expect(created.staff.status).toBe("pending_verification");

    // Suspend ordinary_admin with wrong token -> 422, valid token -> 200
    const badSuspend = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/staff/${created.staff.id}`,
      headers: { cookie: managerCookie },
      payload: { status: "suspended", typedConfirmationToken: "WRONG" },
    });
    expect(badSuspend.statusCode).toBe(422);

    const suspendOk = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/staff/${created.staff.id}`,
      headers: { cookie: managerCookie },
      payload: { status: "suspended", typedConfirmationToken: newStaffEmail },
    });
    expect(suspendOk.statusCode).toBe(200);
    expect(suspendOk.json()).toMatchObject({ staff: { id: created.staff.id, status: "suspended" } });

    // Confirm staff list excludes password_hash and totp_secret_enc
    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const rawList = listRes.body;
    expect(rawList).not.toContain("password_hash");
    expect(rawList).not.toContain("totp_secret_enc");
    expect(rawList).not.toContain("$argon2id$");

    // Scoped audits allow manager (200) while excluding ORDER_PII_VIEWED and ACCOUNT_*
    const ordAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/audit/orders",
      headers: { cookie: managerCookie },
    });
    expect(ordAudit.statusCode).toBe(200);
    const ordEvents = (ordAudit.json() as { entries: Array<{ eventType: string }> }).entries.map(
      (e) => e.eventType
    );
    expect(ordEvents).not.toContain("ORDER_PII_VIEWED");
    expect(ordEvents).not.toContain("ACCOUNT_CREATED");

    const prodAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/audit/products",
      headers: { cookie: managerCookie },
    });
    expect(prodAudit.statusCode).toBe(200);
  });

  it("restricts /api/ops/dev/admins, /api/ops/dev/fees, and /api/ops/dev/audit strictly to Developer (403 for Manager) and enforces CONFIRM-FEES (422)", async () => {
    for (const r of [
      { method: "GET" as const, url: "/api/ops/dev/admins" },
      { method: "POST" as const, url: "/api/ops/dev/admins", payload: {} },
      { method: "GET" as const, url: "/api/ops/dev/fees" },
      { method: "PATCH" as const, url: "/api/ops/dev/fees", payload: {} },
      { method: "GET" as const, url: "/api/ops/dev/audit" },
    ]) {
      const res = await ctx.app.inject({
        method: r.method,
        url: r.url,
        headers: { cookie: managerCookie },
        ...(r.payload ? { payload: r.payload } : {}),
      });
      expect(res.statusCode).toBe(403);
    }

    // Developer can create an admin_manager account via /api/ops/dev/admins
    const newMgrEmail = `mgr-${generateNonSequentialId(16).slice(0, 6).toLowerCase()}@aus.local`;
    const devCreateMgr = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/dev/admins",
      headers: { cookie: devCookie },
      payload: {
        fullName: "Dev-Created Manager",
        email: newMgrEmail,
        role: "admin_manager",
        typedConfirmationToken: newMgrEmail,
      },
    });
    expect(devCreateMgr.statusCode).toBe(201);
    const createdMgr = devCreateMgr.json() as { staff: { id: string; role: string } };
    createdStaffIds.push(createdMgr.staff.id);
    expect(createdMgr.staff.role).toBe("admin_manager");

    // GET fees works for developer
    const getFees = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/fees",
      headers: { cookie: devCookie },
    });
    expect(getFees.statusCode).toBe(200);

    // Missing or wrong CONFIRM-FEES -> 422
    const badFeeRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/dev/fees",
      headers: { cookie: devCookie },
      payload: {
        taxEnabled: true,
        taxRatePercent: 12,
        taxMode: "exclusive",
        serviceChargeEnabled: true,
        serviceChargeType: "flat_idr",
        serviceChargeValue: 3000,
        serviceChargeLabel: "Service Charge",
        serviceChargeTaxable: false,
        changeReason: "Annual regulatory update",
        typedConfirmationToken: "WRONG-TOKEN",
      },
    });
    expect(badFeeRes.statusCode).toBe(422);

    // Exact CONFIRM-FEES -> 200 and appends FEE_CONFIG_UPDATED audit log
    const okFeeRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/dev/fees",
      headers: { cookie: devCookie },
      payload: {
        taxEnabled: true,
        taxRatePercent: 12,
        taxMode: "exclusive",
        serviceChargeEnabled: true,
        serviceChargeType: "flat_idr",
        serviceChargeValue: 3000,
        serviceChargeLabel: "Service Charge",
        serviceChargeTaxable: false,
        changeReason: "Annual regulatory PPN adjustment",
        typedConfirmationToken: "CONFIRM-FEES",
      },
    });
    expect(okFeeRes.statusCode).toBe(200);
    expect(okFeeRes.json()).toMatchObject({ feeConfig: { taxRatePercent: 12, serviceChargeValue: 3000 } });

    // Developer full audit log includes FEE_CONFIG_UPDATED and ACCOUNT_CREATED
    const devAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/audit?limit=100",
      headers: { cookie: devCookie },
    });
    expect(devAudit.statusCode).toBe(200);
    const events = (devAudit.json() as { entries: Array<{ eventType: string }> }).entries.map(
      (e) => e.eventType
    );
    expect(events).toContain("FEE_CONFIG_UPDATED");
    expect(events).toContain("ACCOUNT_CREATED");
  });

  it("enforces read-only Customer PII Vault (405 on all mutations, zero credential leaks) and 3-step Triple-Confirmation Break-Glass with single_customer scoping and instant revoke", async () => {
    // 1. All mutations against /api/ops/dev/customers* return 405 Method Not Allowed for Developer & Manager
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const devMut = await ctx.app.inject({
        method,
        url: `/api/ops/dev/customers/${budi.id}`,
        headers: { cookie: devCookie },
        payload: { fullName: "Tampered" },
      });
      expect(devMut.statusCode).toBe(405);

      const mgrMut = await ctx.app.inject({
        method,
        url: `/api/ops/dev/customers/${budi.id}`,
        headers: { cookie: managerCookie },
        payload: { fullName: "Tampered" },
      });
      expect(mgrMut.statusCode).toBe(405);
    }

    // 2. Developer sees read-only Customer PII vault with zero credential hashes/secrets
    const devList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: devCookie },
    });
    expect(devList.statusCode).toBe(200);
    expect(devList.body).not.toContain("pin_hash");
    expect(devList.body).not.toContain("email_enc");
    expect(devList.body).not.toContain("phone_enc");
    expect(devList.body).not.toContain("email_hmac");
    expect(devList.body).not.toContain("$argon2id$");

    const devDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: devCookie },
    });
    expect(devDetail.statusCode).toBe(200);
    expect(devDetail.json()).toMatchObject({
      customer: {
        id: budi.id,
        fullName: budi.fullName,
        email: budi.email,
      },
    });

    // 3. Admin Manager without active grant receives 403
    const mgrDeniedList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(mgrDeniedList.statusCode).toBe(403);

    const mgrDeniedDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: managerCookie },
    });
    expect(mgrDeniedDetail.statusCode).toBe(403);

    // 4. Manager requests single_customer break-glass grant for budi.id
    const reqRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/pii/request",
      headers: { cookie: managerCookie },
      payload: {
        scope: "single_customer",
        targetCustomerId: budi.id,
        reason: "Customer reported delivery pin mismatch on active order ticket",
        durationMinutes: 60,
      },
    });
    expect(reqRes.statusCode).toBe(201);
    const grantId = (reqRes.json() as { grant: { id: string; status: string } }).grant.id;
    createdGrantIds.push(grantId);

    // 5. Missing/wrong GRANT-PII-ACCESS token -> 422 (does NOT burn fresh step 0 TOTP!)
    const freshTotp = generateTotp(SEEDED_TOTP_BASE32, 0);
    const badGrantToken = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/dev/pii/toggle",
      headers: { cookie: devCookie },
      payload: {
        grantId,
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "WRONG-PII-TOKEN",
        totpCode: freshTotp,
      },
    });
    expect(badGrantToken.statusCode).toBe(422);

    // 6. Replayed TOTP (step -1 already used at login) -> 409 REPLAYED_TOTP
    const replayedTotp = generateTotp(SEEDED_TOTP_BASE32, -1);
    const replayGrant = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/dev/pii/toggle",
      headers: { cookie: devCookie },
      payload: {
        grantId,
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "GRANT-PII-ACCESS",
        totpCode: replayedTotp,
      },
    });
    expect(replayGrant.statusCode).toBe(409);
    expect(replayGrant.json()).toMatchObject({ error: "REPLAYED_TOTP" });

    // 7. Valid 3-step Triple Confirmation (scope + GRANT-PII-ACCESS + fresh TOTP) succeeds!
    const okGrant = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/dev/pii/toggle",
      headers: { cookie: devCookie },
      payload: {
        grantId,
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "GRANT-PII-ACCESS",
        totpCode: freshTotp,
      },
    });
    expect(okGrant.statusCode).toBe(200);
    expect(okGrant.json()).toMatchObject({ grant: { id: grantId, status: "active", scope: "single_customer" } });

    // 8. Scoped Manager read: list returns ONLY budi.id; detail for budi.id -> 200; detail for sari.id -> 403!
    const mgrScopedList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(mgrScopedList.statusCode).toBe(200);
    const scopedCustomers = (mgrScopedList.json() as { customers: Array<{ id: string }> }).customers;
    expect(scopedCustomers).toHaveLength(1);
    expect(scopedCustomers[0]!.id).toBe(budi.id);

    const mgrBudiDetail = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: managerCookie },
    });
    expect(mgrBudiDetail.statusCode).toBe(200);

    const mgrSariDenied = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${sari.id}`,
      headers: { cookie: managerCookie },
    });
    expect(mgrSariDenied.statusCode).toBe(403);

    // 9. Instant revoke immediately returns 403 to Manager
    const revokeRes = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/dev/pii/grants/${grantId}/revoke`,
      headers: { cookie: devCookie },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json()).toMatchObject({ grant: { id: grantId, status: "revoked" } });

    const mgrAfterRevoke = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: managerCookie },
    });
    expect(mgrAfterRevoke.statusCode).toBe(403);

    // 10. Expired grant also denies access immediately (403)
    const expGrantId = `pii_exp_${generateNonSequentialId(16)}`;
    createdGrantIds.push(expGrantId);
    await migrator.query(
      `INSERT INTO ops.pii_breakglass_grants (
         id, requested_by_manager_id, approved_by_developer_id, scope, target_customer_id,
         reason, status, granted_at, expires_at
       ) VALUES ($1,$2,$3,'single_customer',$4,'Expired grant test','active',NOW() - INTERVAL '2 hours',NOW() - INTERVAL '1 minute')`,
      [expGrantId, managerPersona.id, devPersona.id, budi.id]
    );
    const mgrExpired = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: managerCookie },
    });
    expect(mgrExpired.statusCode).toBe(403);

    // Verify immutable audit events were recorded
    const piiAudits = await migrator.query<{ event_type: string }>(
      `SELECT event_type FROM ops.audit_logs
       WHERE event_type IN ('PII_ACCESS_REQUESTED','PII_ACCESS_GRANTED','PII_RECORD_VIEWED','PII_ACCESS_REVOKED')
         AND target_id IN ($1, $2)`,
      [grantId, budi.id]
    );
    const piiEvents = new Set(piiAudits.rows.map((r) => r.event_type));
    expect(piiEvents.has("PII_ACCESS_REQUESTED")).toBe(true);
    expect(piiEvents.has("PII_ACCESS_GRANTED")).toBe(true);
    expect(piiEvents.has("PII_RECORD_VIEWED")).toBe(true);
    expect(piiEvents.has("PII_ACCESS_REVOKED")).toBe(true);
  });
});
