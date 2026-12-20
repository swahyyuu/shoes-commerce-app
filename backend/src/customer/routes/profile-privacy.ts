import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { AddressSchema, ThemePreferenceSchema } from "@aus/shared/contracts";
import {
  AppError,
  computeBlindIndex,
  decryptPii,
  encryptPii,
  generateNonSequentialId,
  maskEmail,
  maskPhone,
  normalizeIndonesianPhone,
  type AppEnv,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm, CustomerSessionRow, CustomerUserRow } from "../auth-realm.js";

const UpdateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  themePreference: ThemePreferenceSchema.optional(),
});

const AddressPatchSchema = AddressSchema.partial().omit({ id: true });

const DeleteAccountSchema = z.object({
  confirmText: z.literal("DELETE-MY-ACCOUNT"),
  accepted: z.literal(true),
});

interface AddressRow {
  id: string;
  user_id: string;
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
  created_at: Date;
  updated_at: Date;
}

function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid request payload",
      { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }
    );
  }
  return parsed.data;
}

function decryptAddress(row: AddressRow, keyHex: string) {
  return {
    id: row.id,
    label: row.label,
    recipientName: decryptPii(row.recipient_name_enc, keyHex),
    recipientPhone: decryptPii(row.recipient_phone_enc, keyHex),
    province: row.province,
    city: row.city,
    district: row.district,
    postalCode: row.postal_code,
    streetAddress: decryptPii(row.street_address_enc, keyHex),
    latitude: Number(decryptPii(row.latitude_enc, keyHex)),
    longitude: Number(decryptPii(row.longitude_enc, keyHex)),
    isDefault: row.is_default,
    createdAt: row.created_at.toISOString(),
  };
}

function safeProfile(user: CustomerUserRow) {
  return {
    id: user.id,
    fullName: user.full_name,
    emailMasked: user.email_masked,
    phoneMasked: user.phone_masked,
    emailVerified: user.email_verified,
    phoneVerified: user.phone_verified,
    termsVersion: user.terms_version,
    termsAcceptedAt: user.terms_accepted_at.toISOString(),
    themePreference: user.theme_preference,
    lastActiveAt: user.last_active_at.toISOString(),
  };
}

export async function registerProfilePrivacyRoutes(
  app: FastifyInstance,
  deps: {
    env: AppEnv;
    pool: Pool;
    realm: CustomerAuthRealm;
    rateLimiter: IRateLimitStoreAdapter;
  }
): Promise<void> {
  // FR-07: Profile read & update
  app.get("/api/store/me", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    return safeProfile(user);
  });

  app.patch("/api/store/me", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const patch = parseOrThrow(UpdateProfileSchema, req.body);
    const updated = await deps.pool.query<CustomerUserRow>(
      `UPDATE auth_customer.users
       SET full_name = COALESCE($2, full_name),
           theme_preference = COALESCE($3, theme_preference),
           updated_at = NOW()
       WHERE id = $1 AND status = 'active'
       RETURNING *`,
      [user.id, patch.fullName ?? null, patch.themePreference ?? null]
    );
    return safeProfile(updated.rows[0]!);
  });

  // FR-07: Encrypted Address CRUD with Indonesia coordinate bounds
  app.get("/api/store/addresses", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<AddressRow>(
      "SELECT * FROM commerce.customer_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC",
      [user.id]
    );
    return {
      addresses: res.rows.map((r) => decryptAddress(r, deps.env.PII_ENCRYPTION_KEY_HEX)),
    };
  });

  app.post("/api/store/addresses", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(AddressSchema.omit({ id: true }), req.body);
    const id = `adr_${generateNonSequentialId(16)}`;
    const phone = normalizeIndonesianPhone(body.recipientPhone);

    if (body.isDefault) {
      await deps.pool.query(
        "UPDATE commerce.customer_addresses SET is_default = FALSE WHERE user_id = $1",
        [user.id]
      );
    }

    const res = await deps.pool.query<AddressRow>(
      `INSERT INTO commerce.customer_addresses (
         id, user_id, label, recipient_name_enc, recipient_phone_enc,
         province, city, district, postal_code, street_address_enc,
         latitude_enc, longitude_enc, is_default
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        id,
        user.id,
        body.label,
        encryptPii(body.recipientName, deps.env.PII_ENCRYPTION_KEY_HEX),
        encryptPii(phone, deps.env.PII_ENCRYPTION_KEY_HEX),
        body.province,
        body.city,
        body.district,
        body.postalCode,
        encryptPii(body.streetAddress, deps.env.PII_ENCRYPTION_KEY_HEX),
        encryptPii(String(body.latitude), deps.env.PII_ENCRYPTION_KEY_HEX),
        encryptPii(String(body.longitude), deps.env.PII_ENCRYPTION_KEY_HEX),
        body.isDefault,
      ]
    );
    return reply.status(201).send(decryptAddress(res.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX));
  });

  app.patch<{ Params: { addressId: string } }>("/api/store/addresses/:addressId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const patch = parseOrThrow(AddressPatchSchema, req.body);
    const existingRes = await deps.pool.query<AddressRow>(
      "SELECT * FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2 LIMIT 1",
      [req.params.addressId, user.id]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");

    if (patch.isDefault) {
      await deps.pool.query(
        "UPDATE commerce.customer_addresses SET is_default = FALSE WHERE user_id = $1 AND id <> $2",
        [user.id, existing.id]
      );
    }

    const res = await deps.pool.query<AddressRow>(
      `UPDATE commerce.customer_addresses
       SET label = COALESCE($3, label),
           recipient_name_enc = COALESCE($4, recipient_name_enc),
           recipient_phone_enc = COALESCE($5, recipient_phone_enc),
           province = COALESCE($6, province),
           city = COALESCE($7, city),
           district = COALESCE($8, district),
           postal_code = COALESCE($9, postal_code),
           street_address_enc = COALESCE($10, street_address_enc),
           latitude_enc = COALESCE($11, latitude_enc),
           longitude_enc = COALESCE($12, longitude_enc),
           is_default = COALESCE($13, is_default),
           updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [
        existing.id,
        user.id,
        patch.label ?? null,
        patch.recipientName ? encryptPii(patch.recipientName, deps.env.PII_ENCRYPTION_KEY_HEX) : null,
        patch.recipientPhone
          ? encryptPii(normalizeIndonesianPhone(patch.recipientPhone), deps.env.PII_ENCRYPTION_KEY_HEX)
          : null,
        patch.province ?? null,
        patch.city ?? null,
        patch.district ?? null,
        patch.postalCode ?? null,
        patch.streetAddress ? encryptPii(patch.streetAddress, deps.env.PII_ENCRYPTION_KEY_HEX) : null,
        patch.latitude !== undefined
          ? encryptPii(String(patch.latitude), deps.env.PII_ENCRYPTION_KEY_HEX)
          : null,
        patch.longitude !== undefined
          ? encryptPii(String(patch.longitude), deps.env.PII_ENCRYPTION_KEY_HEX)
          : null,
        patch.isDefault ?? null,
      ]
    );
    return decryptAddress(res.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX);
  });

  app.delete<{ Params: { addressId: string } }>("/api/store/addresses/:addressId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query(
      "DELETE FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2",
      [req.params.addressId, user.id]
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    }
    return { deleted: true };
  });

  // FR-07: Active device sessions list, single revoke, logout-all
  app.get("/api/store/sessions", async (req) => {
    const { user, session } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<CustomerSessionRow>(
      `SELECT * FROM auth_customer.sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
       ORDER BY last_active_at DESC`,
      [user.id]
    );
    return {
      sessions: res.rows.map((s) => ({
        id: s.id,
        deviceLabel: s.device_label,
        ipSummary: s.ip_summary,
        lastActiveAt: s.last_active_at.toISOString(),
        expiresAt: s.expires_at.toISOString(),
        createdAt: s.created_at.toISOString(),
        isCurrent: s.id === session.id,
      })),
    };
  });

  app.delete<{ Params: { sessionId: string } }>("/api/store/sessions/:sessionId", async (req, reply) => {
    const { user, session } = await deps.realm.requireCustomerSession(req, {
      requireFreshStepUp: true,
    });
    const res = await deps.pool.query<{ id: string }>(
      `UPDATE auth_customer.sessions
       SET revoked_at = NOW()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [req.params.sessionId, user.id]
    );
    if (!res.rows[0]) {
      throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
    }
    if (res.rows[0].id === session.id) {
      deps.realm.clearCustomerCookie(reply);
    }
    return { revoked: true, id: res.rows[0].id };
  });

  app.post("/api/store/sessions/logout-all", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query(
      "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [user.id]
    );
    deps.realm.clearCustomerCookie(reply);
    return { revokedCount: res.rowCount ?? 0 };
  });

  // FR-25: Data Export (strictly 1 per 24 hours)
  app.post("/api/store/privacy/export", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req, { requireFreshStepUp: true });
    const rl = await deps.rateLimiter.consume(`rl:export:${user.id}`, 1, 86_400);
    if (!rl.allowed) {
      reply.header("Retry-After", String(rl.retryAfterSeconds));
      throw new AppError(
        429,
        "EXPORT_RATE_LIMITED",
        "Data export is limited to 1 request every 24 hours"
      );
    }
    const recent = await deps.pool.query<{ created_at: Date }>(
      `SELECT created_at FROM commerce.privacy_requests
       WHERE user_id = $1 AND request_type = 'export' AND status = 'completed'
         AND created_at > NOW() - INTERVAL '24 hours'
       ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    if (recent.rows[0]) {
      const retryAfter = Math.max(
        1,
        Math.ceil((recent.rows[0].created_at.getTime() + 24 * 60 * 60 * 1000 - Date.now()) / 1000)
      );
      reply.header("Retry-After", String(retryAfter));
      throw new AppError(
        429,
        "EXPORT_RATE_LIMITED",
        "Data export is limited to 1 request every 24 hours"
      );
    }

    const [addresses, orders, reviews, tickets] = await Promise.all([
      deps.pool.query<AddressRow>(
        "SELECT * FROM commerce.customer_addresses WHERE user_id = $1 ORDER BY created_at DESC",
        [user.id]
      ),
      deps.pool.query(
        `SELECT lookup_code, status, payment_channel, payment_status, total_payment_idr, shipping_province, created_at
         FROM commerce.orders WHERE user_id = $1 ORDER BY created_at DESC`,
        [user.id]
      ),
      deps.pool.query(
        "SELECT product_id, rating, comment, created_at FROM commerce.reviews WHERE user_id = $1 ORDER BY created_at DESC",
        [user.id]
      ),
      deps.pool.query(
        "SELECT ticket_code, category, subject, status, created_at FROM commerce.support_tickets WHERE user_id = $1 ORDER BY created_at DESC",
        [user.id]
      ),
    ]);

    await deps.pool.query(
      `INSERT INTO commerce.privacy_requests (id, user_id, request_type, status)
       VALUES ($1,$2,'export','completed')`,
      [`prv_${generateNonSequentialId(16)}`, user.id]
    );

    return reply.status(200).send({
      exportedAt: new Date().toISOString(),
      profile: {
        ...safeProfile(user),
        email: decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
        phone: decryptPii(user.phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
      },
      addresses: addresses.rows.map((r) => decryptAddress(r, deps.env.PII_ENCRYPTION_KEY_HEX)),
      orders: orders.rows,
      reviews: reviews.rows,
      supportTickets: tickets.rows,
    });
  });

  // FR-25: Guarded anonymizing account deletion (409 when active orders/returns exist)
  app.post("/api/store/privacy/delete", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req, { requireFreshStepUp: true });
    parseOrThrow(DeleteAccountSchema, req.body);

    const activeOrders = await deps.pool.query<{ lookup_code: string }>(
      `SELECT lookup_code FROM commerce.orders
       WHERE user_id = $1 AND status IN ('pending_payment','paid','packing','shipped')
       ORDER BY created_at DESC`,
      [user.id]
    );
    const activeReturns = await deps.pool.query<{ request_code: string }>(
      `SELECT request_code FROM commerce.return_exchange_requests
       WHERE user_id = $1 AND status NOT IN ('rejected','completed','refunded')
       ORDER BY created_at DESC`,
      [user.id]
    );

    const blockingCodes = [
      ...activeOrders.rows.map((r) => r.lookup_code),
      ...activeReturns.rows.map((r) => r.request_code),
    ];
    if (blockingCodes.length > 0) {
      await deps.pool.query(
        `INSERT INTO commerce.privacy_requests (id, user_id, request_type, status)
         VALUES ($1,$2,'deletion','blocked_active_orders')`,
        [`prv_${generateNonSequentialId(16)}`, user.id]
      );
      throw new AppError(
        409,
        "ACTIVE_ORDERS_BLOCK_DELETE",
        "Account cannot be deleted while active orders or returns are in progress",
        { blockingCodes }
      );
    }

    const anonToken = generateNonSequentialId(18);
    const anonEmail = `deleted-${anonToken}@anonymized.invalid`;
    const anonPhone = `+62000${String(Date.now()).slice(-9)}`;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE auth_customer.users
         SET full_name = 'Deleted User',
             email_enc = $2,
             email_hmac = $3,
             email_masked = $4,
             phone_enc = $5,
             phone_hmac = $6,
             phone_masked = $7,
             avatar_path = NULL,
             status = 'anonymized',
             updated_at = NOW()
         WHERE id = $1`,
        [
          user.id,
          encryptPii(anonEmail, deps.env.PII_ENCRYPTION_KEY_HEX),
          computeBlindIndex(anonEmail, deps.env.PII_HMAC_KEY_HEX),
          maskEmail(anonEmail),
          encryptPii(anonPhone, deps.env.PII_ENCRYPTION_KEY_HEX),
          computeBlindIndex(anonPhone, deps.env.PII_HMAC_KEY_HEX),
          maskPhone(anonPhone),
        ]
      );
      await client.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM commerce.attached_payment_methods WHERE user_id = $1", [
        user.id,
      ]);
      await client.query("DELETE FROM commerce.customer_addresses WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM commerce.wishlists WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM commerce.back_in_stock_alerts WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM auth_customer.passkeys WHERE user_id = $1", [user.id]);
      await client.query(
        `UPDATE auth_customer.pin_credentials
         SET pin_hash = 'anonymized', failed_attempts = 0, locked_until = NULL, updated_at = NOW()
         WHERE user_id = $1`,
        [user.id]
      );
      await client.query(
        "UPDATE auth_customer.sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
        [user.id]
      );
      await client.query(
        `INSERT INTO commerce.privacy_requests (id, user_id, request_type, status)
         VALUES ($1,$2,'deletion','completed')`,
        [`prv_${generateNonSequentialId(16)}`, user.id]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    deps.realm.clearCustomerCookie(reply);
    return reply.status(200).send({ anonymized: true });
  });
}
