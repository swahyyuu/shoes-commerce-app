import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const STAFF_EMAIL = "staff1@aus.local";
const STAFF_PASS = "AdmLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

const randomCode = (prefix: string) =>
  `${prefix}${generateNonSequentialId(16)
    .slice(0, 4)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "X")}`;

describe("v1.12.0 Wave 5: Migration 031, Courier Soft-Delete, Pending-to-Live Rollout, E1 Unpublished Changes Staging & Min-1 Guard (FR-1200-08)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;
  let managerCookie = "";
  let staffCookie = "";

  const createdCourierIds: string[] = [];
  const createdCourierCodes: string[] = [];
  const createdOrderIds: string[] = [];
  let savedSeedStates: Array<{
    id: string;
    is_active: boolean;
    storefront_status: string;
    deleted_at: Date | null;
    unpublished_changes_json: Record<string, unknown> | null;
  }> = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    await Promise.all([migrator.connect(), customerDb.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

    const seedRes = await migrator.query<{
      id: string;
      is_active: boolean;
      storefront_status: string;
      deleted_at: Date | null;
      unpublished_changes_json: Record<string, unknown> | null;
    }>(
      `SELECT id, is_active, storefront_status, deleted_at, unpublished_changes_json
       FROM commerce.couriers
       WHERE courier_code IN ('JNE', 'SICEPAT', 'JNT', 'ANTERAJA')`
    );
    savedSeedStates = seedRes.rows;

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = ANY($1::text[])",
      [[MANAGER_EMAIL, STAFF_EMAIL]]
    );
    const [mgrLogin, stfLogin] = await Promise.all([
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: MANAGER_EMAIL,
          password: MANAGER_PASS,
          code: generateTotp(SEEDED_TOTP_BASE32, 0),
        },
      }),
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: STAFF_EMAIL,
          password: STAFF_PASS,
          code: generateTotp(SEEDED_TOTP_BASE32, 0),
        },
      }),
    ]);
    expect(mgrLogin.statusCode).toBe(200);
    expect(stfLogin.statusCode).toBe(200);
    managerCookie = extractStaffCookie(mgrLogin.headers["set-cookie"]);
    staffCookie = extractStaffCookie(stfLogin.headers["set-cookie"]);
  });

  afterAll(async () => {
    try {
      for (const s of savedSeedStates) {
        await migrator.query(
          `UPDATE commerce.couriers
           SET is_active = $2,
               storefront_status = $3,
               deleted_at = $4,
               unpublished_changes_json = $5::jsonb,
               updated_at = NOW()
           WHERE id = $1`,
          [
            s.id,
            s.is_active,
            s.storefront_status,
            s.deleted_at,
            s.unpublished_changes_json ? JSON.stringify(s.unpublished_changes_json) : null,
          ]
        );
      }
      if (createdOrderIds.length > 0) {
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
          createdOrderIds,
        ]);
      }
      if (createdCourierIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.courier_service_tiers WHERE courier_id = ANY($1::text[])",
          [createdCourierIds]
        );
        await migrator.query("DELETE FROM commerce.couriers WHERE id = ANY($1::text[])", [
          createdCourierIds,
        ]);
      }
      void createdCourierCodes;
    } finally {
      await Promise.allSettled([
        opsCtx?.app.close(),
        custCtx?.app.close(),
        redis?.quit(),
        customerDb?.end(),
        migrator?.end(),
      ]);
    }
  });

  it("applies Migration 031 2x idempotently (count:31), keeps 4 seeded couriers live, and preserves least-privilege customer DB grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(31);
    expect(second.length).toBe(first.length);
    expect(first).toContain("031_v1120_courier_soft_delete_and_rollout.sql");

    const seeded = await migrator.query<{
      courier_code: string;
      storefront_status: string;
      is_active: boolean;
      deleted_at: Date | null;
    }>(
      `SELECT courier_code, storefront_status, is_active, deleted_at
       FROM commerce.couriers
       WHERE courier_code IN ('JNE', 'SICEPAT', 'JNT', 'ANTERAJA')
       ORDER BY courier_code ASC`
    );
    expect(seeded.rows).toHaveLength(4);
    for (const row of seeded.rows) {
      expect(row.storefront_status).toBe("live");
      expect(row.is_active).toBe(true);
      expect(row.deleted_at).toBeNull();
    }

    await expect(
      customerDb.query(
        "UPDATE commerce.couriers SET storefront_status = 'paused' WHERE courier_code = 'JNE'"
      )
    ).rejects.toThrow(/permission denied/i);
  });

  it("enforces pending_approval on create, Decision 3A validation, Apply to Checkout rollout, E1 unpublished changes staging, soft-delete/restore, historical order snapshot, and Basic Admin 403", async () => {
    const code = randomCode("W5C");
    createdCourierCodes.push(code);

    // Decision 3A invalid rate / ETA rejected 422
    const badCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload: {
        courierCode: code,
        courierName: "Wave 5 Parcel",
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: "abc",
            etaMinDays: 3,
            etaMaxDays: 2,
            isActive: true,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(badCreate.statusCode).toBe(422);

    // Basic Admin 403 on create
    const staffCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: staffCookie },
      payload: {
        courierCode: code,
        courierName: "Wave 5 Parcel",
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 19000,
            etaMinDays: 2,
            etaMaxDays: 4,
            isActive: true,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(staffCreate.statusCode).toBe(403);

    // Create ALWAYS forces pending_approval even if isActive: true is passed
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload: {
        courierCode: code,
        courierName: "Wave 5 Parcel",
        isActive: true,
        storefrontStatus: "live",
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 19000,
            etaMinDays: 2,
            etaMaxDays: 4,
            isActive: true,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = (
      createRes.json() as {
        courier: {
          id: string;
          storefrontStatus: string;
          deletedAt: string | null;
          serviceTiers: Array<{ id: string }>;
        };
      }
    ).courier;
    createdCourierIds.push(created.id);
    const tierId = created.serviceTiers[0]!.id;
    expect(created.storefrontStatus).toBe("pending_approval");
    expect(created.deletedAt).toBeNull();

    // Absent from Customer Checkout while pending_approval
    const storeBefore = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string; courierName: string; serviceTiers: Array<{ baseRateIdr: number }> }> };
    expect(storeBefore.couriers.find((c) => c.id === created.id)).toBeUndefined();

    // Basic Admin 403 on all remaining mutation routes
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/couriers/${created.id}/apply`,
          headers: { cookie: staffCookie },
          payload: { typedConfirmationToken: `APPLY ${code}` },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await opsCtx.app.inject({
          method: "PATCH",
          url: `/api/ops/couriers/${created.id}`,
          headers: { cookie: staffCookie },
          payload: { courierName: "Blocked", typedConfirmationToken: code },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/couriers/${created.id}/pause`,
          headers: { cookie: staffCookie },
          payload: { typedConfirmationToken: `PAUSE ${code}` },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await opsCtx.app.inject({
          method: "DELETE",
          url: `/api/ops/couriers/${created.id}`,
          headers: { cookie: staffCookie },
          payload: { typedConfirmationToken: `DELETE ${code}` },
        })
      ).statusCode
    ).toBe(403);

    // Wrong typed phrase rejected 422
    const badTokenApply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${created.id}/apply`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: "WRONG" },
    });
    expect(badTokenApply.statusCode).toBe(422);

    // Apply to Checkout promotes to live & stamps approval + audit_logs
    const applyRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${created.id}/apply`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: `APPLY ${code}` },
    });
    expect(applyRes.statusCode).toBe(200);
    const applied = (
      applyRes.json() as {
        courier: { storefrontStatus: string; approvedByStaffId: string | null; approvedAt: string | null };
      }
    ).courier;
    expect(applied.storefrontStatus).toBe("live");
    expect(applied.approvedByStaffId).toBeTruthy();
    expect(applied.approvedAt).toBeTruthy();

    const storeLive = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string; courierName: string; serviceTiers: Array<{ baseRateIdr: number }> }> };
    const liveRow = storeLive.couriers.find((c) => c.id === created.id);
    expect(liveRow?.courierName).toBe("Wave 5 Parcel");
    expect(liveRow?.serviceTiers[0]?.baseRateIdr).toBe(19000);

    // E1: editing a LIVE courier stages into unpublished_changes_json while Checkout serves OLD snapshot
    const stageRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/couriers/${created.id}`,
      headers: { cookie: managerCookie },
      payload: {
        courierName: "Wave 5 Express Updated",
        serviceTiers: [
          {
            id: tierId,
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 25000,
            etaMinDays: 1,
            etaMaxDays: 2,
            isActive: true,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(stageRes.statusCode).toBe(200);
    const staged = (
      stageRes.json() as {
        courier: {
          courierName: string;
          unpublishedChanges: Record<string, unknown> | null;
        };
      }
    ).courier;
    expect(staged.courierName).toBe("Wave 5 Parcel");
    expect(staged.unpublishedChanges).toBeTruthy();

    const storeStillOld = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string; courierName: string; serviceTiers: Array<{ baseRateIdr: number }> }> };
    const oldCheckoutView = storeStillOld.couriers.find((c) => c.id === created.id);
    expect(oldCheckoutView?.courierName).toBe("Wave 5 Parcel");
    expect(oldCheckoutView?.serviceTiers[0]?.baseRateIdr).toBe(19000);

    // Apply Changes merges staged E1 payload & clears unpublished_changes_json
    const applyChangesRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${created.id}/apply`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: `APPLY ${code}` },
    });
    expect(applyChangesRes.statusCode).toBe(200);
    const afterApply = (
      applyChangesRes.json() as {
        courier: { courierName: string; unpublishedChanges: Record<string, unknown> | null };
      }
    ).courier;
    expect(afterApply.courierName).toBe("Wave 5 Express Updated");
    expect(afterApply.unpublishedChanges).toBeNull();

    const storeUpdated = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string; courierName: string; serviceTiers: Array<{ baseRateIdr: number }> }> };
    const updatedCheckoutView = storeUpdated.couriers.find((c) => c.id === created.id);
    expect(updatedCheckoutView?.courierName).toBe("Wave 5 Express Updated");
    expect(updatedCheckoutView?.serviceTiers[0]?.baseRateIdr).toBe(25000);

    // Insert a lightweight historical order snapshot referencing this courier before soft-delete
    const anyUserRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users LIMIT 1"
    );
    const userId = anyUserRes.rows[0]?.id;
    let orderId: string | null = null;
    if (userId) {
      orderId = `ord_w5_${generateNonSequentialId(16)}`;
      createdOrderIds.push(orderId);
      await migrator.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at,
           merchandise_subtotal_idr, discount_amount_idr, net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr,
           total_payment_idr, courier_name_snapshot, courier_tier_snapshot, awb_tracking_number,
           shipping_province, shipping_snapshot_enc, idempotency_key
         ) VALUES (
           $1,$2,$3,$4,'shipped','qris','paid',
           $6, NOW() + INTERVAL '24 hours',
           500000,0,500000,25000,
           'flat_idr',2500,2500,
           'exclusive',11.00,55000,
           582500,'Wave 5 Express Updated','REG','W5AWB123456',
           'DKI Jakarta','v1:000000000000000000000000:00000000000000000000000000000000:00',$5
         )`,
        [orderId, `tok_w5_${orderId}`, `W5-${orderId.slice(-6).toUpperCase()}`, userId, `idem_${orderId}`, `PAY-${orderId}`]
      );
    }

    // Soft-delete preserves row in DB, sets is_active=false + deleted_at, removes from Checkout
    const delRes = await opsCtx.app.inject({
      method: "DELETE",
      url: `/api/ops/couriers/${created.id}`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: `DELETE ${code}` },
    });
    expect(delRes.statusCode).toBe(200);
    const dbDeleted = await migrator.query<{
      is_active: boolean;
      storefront_status: string;
      deleted_at: Date | null;
    }>("SELECT is_active, storefront_status, deleted_at FROM commerce.couriers WHERE id = $1", [
      created.id,
    ]);
    expect(dbDeleted.rows[0]?.is_active).toBe(false);
    expect(dbDeleted.rows[0]?.storefront_status).toBe("paused");
    expect(dbDeleted.rows[0]?.deleted_at).not.toBeNull();

    const storeAfterDel = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string }> };
    expect(storeAfterDel.couriers.find((c) => c.id === created.id)).toBeUndefined();

    // Reject mutating/applying archived courier (409)
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/couriers/${created.id}/apply`,
          headers: { cookie: managerCookie },
          payload: { typedConfirmationToken: `APPLY ${code}` },
        })
      ).statusCode
    ).toBe(409);

    // Historical order retains saved courier snapshot unchanged
    if (orderId) {
      const ordSnap = await migrator.query<{
        courier_name_snapshot: string;
        awb_tracking_number: string;
      }>("SELECT courier_name_snapshot, awb_tracking_number FROM commerce.orders WHERE id = $1", [
        orderId,
      ]);
      expect(ordSnap.rows[0]?.courier_name_snapshot).toBe("Wave 5 Express Updated");
      expect(ordSnap.rows[0]?.awb_tracking_number).toBe("W5AWB123456");
    }

    // Basic Admin 403 on restore
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/couriers/${created.id}/restore`,
          headers: { cookie: staffCookie },
          payload: { typedConfirmationToken: `RESTORE ${code}` },
        })
      ).statusCode
    ).toBe(403);

    // Restore moves strictly back to pending_approval (NOT live)
    const restoreRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${created.id}/restore`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: `RESTORE ${code}` },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restored = (
      restoreRes.json() as {
        courier: { storefrontStatus: string; isActive: boolean; deletedAt: string | null };
      }
    ).courier;
    expect(restored.storefrontStatus).toBe("pending_approval");
    expect(restored.isActive).toBe(true);
    expect(restored.deletedAt).toBeNull();

    const storeAfterRestore = (
      await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" })
    ).json() as { couriers: Array<{ id: string }> };
    expect(storeAfterRestore.couriers.find((c) => c.id === created.id)).toBeUndefined();

    // Verify audit logs recorded key lifecycle events
    const auditRes = await migrator.query<{ event_type: string }>(
      "SELECT event_type FROM ops.audit_logs WHERE target_id = $1",
      [code]
    );
    const events = auditRes.rows.map((r) => r.event_type);
    expect(events).toEqual(
      expect.arrayContaining([
        "COURIER_CREATED",
        "COURIER_APPLIED_TO_CHECKOUT",
        "COURIER_CHANGES_STAGED",
        "COURIER_CHANGES_APPLIED",
        "COURIER_SOFT_DELETED",
        "COURIER_RESTORED",
      ])
    );
  });

  it("enforces atomic min-1 active checkout courier guard (HTTP 409 MIN_ONE_ACTIVE_COURIER) on both Pause and Soft-Delete", async () => {
    const liveRes = await migrator.query<{ id: string; courier_code: string }>(
      `SELECT id, courier_code FROM commerce.couriers
       WHERE storefront_status = 'live' AND is_active = TRUE AND deleted_at IS NULL
       ORDER BY courier_code ASC`
    );
    expect(liveRes.rows.length).toBeGreaterThanOrEqual(1);
    const keeper = liveRes.rows[0]!;
    const others = liveRes.rows.slice(1);

    try {
      for (const o of others) {
        const res = await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/couriers/${o.id}/pause`,
          headers: { cookie: managerCookie },
          payload: { typedConfirmationToken: `PAUSE ${o.courier_code}` },
        });
        expect(res.statusCode).toBe(200);
      }

      const pauseLast = await opsCtx.app.inject({
        method: "POST",
        url: `/api/ops/couriers/${keeper.id}/pause`,
        headers: { cookie: managerCookie },
        payload: { typedConfirmationToken: `PAUSE ${keeper.courier_code}` },
      });
      expect(pauseLast.statusCode).toBe(409);
      expect((pauseLast.json() as { error?: string }).error).toBe(
        "MIN_ONE_ACTIVE_COURIER"
      );

      const deleteLast = await opsCtx.app.inject({
        method: "DELETE",
        url: `/api/ops/couriers/${keeper.id}`,
        headers: { cookie: managerCookie },
        payload: { typedConfirmationToken: `DELETE ${keeper.courier_code}` },
      });
      expect(deleteLast.statusCode).toBe(409);
      expect((deleteLast.json() as { error?: string }).error).toBe(
        "MIN_ONE_ACTIVE_COURIER"
      );
    } finally {
      for (const o of others) {
        await migrator.query(
          `UPDATE commerce.couriers
           SET storefront_status = 'live', is_active = TRUE, deleted_at = NULL, updated_at = NOW()
           WHERE id = $1`,
          [o.id]
        );
      }
    }
  });
});
