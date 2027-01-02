import { randomInt } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { z } from "zod";
import {
  AddressSchema,
  CustomerEmailChangeRequestOtpSchema,
  CustomerEmailChangeVerifyOtpSchema,
  CustomerProfileUpdateSchema,
} from "@aus/shared/contracts";
import {
  AppError,
  computeBlindIndex,
  decryptPii,
  encryptPii,
  generateNonSequentialId,
  hashSecret,
  maskEmail,
  maskPhone,
  normalizeIndonesianPhone,
  parseOrThrow,
  verifySecret,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import {
  formatCustomerSessionTiming,
  type CustomerAuthRealm,
  type CustomerSessionRow,
  type CustomerUserRow,
} from "../auth-realm.js";

const EMAIL_CHANGE_OTP_TTL_SECONDS = 10 * 60;
const EMAIL_CHANGE_OTP_COOLDOWN_SECONDS = 60;
const EMAIL_CHANGE_OTP_MAX_ATTEMPTS = 5;
const EMAIL_CHANGE_OTP_MAX_PER_HOUR = 5;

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
  courier_notes: string | null;
  latitude_enc: string;
  longitude_enc: string;
  is_default: boolean;
  created_at: Date;
  updated_at: Date;
}

interface PendingEmailChangeRecord {
  userId: string;
  newEmailEnc: string;
  newEmailHmac: string;
  newEmailMasked: string;
  codeHash: string;
  attempts: number;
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
    courierNotes: row.courier_notes ?? "",
    latitude: Number(decryptPii(row.latitude_enc, keyHex)),
    longitude: Number(decryptPii(row.longitude_enc, keyHex)),
    isDefault: row.is_default,
    createdAt: row.created_at.toISOString(),
  };
}

function safeProfile(user: CustomerUserRow, piiKeyHex: string) {
  return {
    id: user.id,
    fullName: user.full_name,
    email: decryptPii(user.email_enc, piiKeyHex),
    emailMasked: user.email_masked,
    phone: user.phone_enc ? decryptPii(user.phone_enc, piiKeyHex) : null,
    phoneMasked: user.phone_masked ?? "",
    emailVerified: user.email_verified,
    phoneVerified: user.phone_verified,
    pinSetupRequired: user.pin_setup_required,
    termsVersion: user.terms_version,
    termsAcceptedAt: user.terms_accepted_at.toISOString(),
    createdAt: user.created_at.toISOString(),
    themePreference: user.theme_preference,
    lastActiveAt: user.last_active_at.toISOString(),
  };
}

export async function registerProfilePrivacyRoutes(
  app: FastifyInstance,
  deps: {
    env: AppEnv;
    pool: Pool;
    redis: Redis;
    realm: CustomerAuthRealm;
    notifications: INotificationDeliveryAdapter;
    rateLimiter: IRateLimitStoreAdapter;
  }
): Promise<void> {
  const emailChangeRedisKey = (challengeId: string) => `emailchg:${challengeId}`;

  const handleProfileUpdate = async (req: FastifyRequest, reply: FastifyReply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const patch = parseOrThrow(CustomerProfileUpdateSchema, req.body, "Invalid request payload", true);

    let phoneEnc: string | null = null;
    let phoneHmac: string | null = null;
    let phoneMasked: string | null = null;
    if (patch.phone !== undefined) {
      const normalized = normalizeIndonesianPhone(patch.phone);
      const nextHmac = computeBlindIndex(normalized, deps.env.PII_HMAC_KEY_HEX);
      if (nextHmac !== user.phone_hmac) {
        const dup = await deps.pool.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE phone_hmac = $1 AND id <> $2 LIMIT 1",
          [nextHmac, user.id]
        );
        if (dup.rows[0]) {
          throw new AppError(409, "PHONE_IN_USE", "That phone number is already linked to another account.");
        }
      }
      phoneEnc = encryptPii(normalized, deps.env.PII_ENCRYPTION_KEY_HEX);
      phoneHmac = nextHmac;
      phoneMasked = maskPhone(normalized);
    }

    try {
      const updated = await deps.pool.query<CustomerUserRow>(
        `UPDATE auth_customer.users
         SET full_name = COALESCE($2, full_name),
             phone_enc = COALESCE($3, phone_enc),
             phone_hmac = COALESCE($4, phone_hmac),
             phone_masked = COALESCE($5, phone_masked),
             theme_preference = COALESCE($6, theme_preference),
             updated_at = NOW()
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [
          user.id,
          patch.fullName ?? null,
          phoneEnc,
          phoneHmac,
          phoneMasked,
          patch.themePreference ?? null,
        ]
      );
      return reply.status(200).send(safeProfile(updated.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX));
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        throw new AppError(409, "PHONE_IN_USE", "That phone number is already linked to another account.");
      }
      throw err;
    }
  };

  // FR-07 & FR-add-C10: Profile read & update (#13 createdAt, #16 immediate Name/Phone save, session timing metadata)
  app.get("/api/store/me", async (req) => {
    const { user, session } = await deps.realm.requireCustomerSession(req);
    return {
      ...safeProfile(user, deps.env.PII_ENCRYPTION_KEY_HEX),
      session: formatCustomerSessionTiming(session),
    };
  });

  app.patch("/api/store/me", handleProfileUpdate);
  app.patch("/api/store/profile", handleProfileUpdate);

  // #16 (AUTH-140-02): Verified Email Change via single-use Redis 6-digit OTP to NEW email
  app.post("/api/store/profile/email/request-otp", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(CustomerEmailChangeRequestOtpSchema, req.body, "Invalid email address", true);
    const newEmail = body.newEmail.trim().toLowerCase();
    const newEmailHmac = computeBlindIndex(newEmail, deps.env.PII_HMAC_KEY_HEX);

    if (newEmailHmac === user.email_hmac) {
      throw new AppError(422, "SAME_EMAIL", "Enter a different email address than your current login email.");
    }

    const cooldown = await deps.rateLimiter.consume(
      `rl:emailchg:cd:${user.id}`,
      1,
      EMAIL_CHANGE_OTP_COOLDOWN_SECONDS
    );
    if (!cooldown.allowed) {
      reply.header("Retry-After", String(cooldown.retryAfterSeconds));
      throw new AppError(
        429,
        "OTP_COOLDOWN",
        `Please wait ${cooldown.retryAfterSeconds}s before requesting another verification code.`
      );
    }

    const hourly = await deps.rateLimiter.consume(
      `rl:emailchg:hr:${user.id}`,
      EMAIL_CHANGE_OTP_MAX_PER_HOUR,
      3600
    );
    if (!hourly.allowed) {
      reply.header("Retry-After", String(hourly.retryAfterSeconds));
      throw new AppError(429, "OTP_RATE_LIMIT", "Hourly email verification limit reached.");
    }

    const challengeId = `ech_${generateNonSequentialId(16)}`;
    const newEmailMasked = maskEmail(newEmail);
    const expiresAt = new Date(Date.now() + EMAIL_CHANGE_OTP_TTL_SECONDS * 1000);

    // Duplicate-email safe / anti-enumeration: return identical 200 shape without leaking other accounts or sending mail.
    const dup = await deps.pool.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_hmac = $1 AND id <> $2 LIMIT 1",
      [newEmailHmac, user.id]
    );
    if (dup.rows[0]) {
      return reply.status(200).send({
        sent: true,
        challengeId,
        newEmailMasked,
        expiresAt: expiresAt.toISOString(),
        cooldownSeconds: EMAIL_CHANGE_OTP_COOLDOWN_SECONDS,
      });
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const codeHash = await hashSecret(code);
    const record: PendingEmailChangeRecord = {
      userId: user.id,
      newEmailEnc: encryptPii(newEmail, deps.env.PII_ENCRYPTION_KEY_HEX),
      newEmailHmac,
      newEmailMasked,
      codeHash,
      attempts: 0,
    };

    await deps.redis.set(
      emailChangeRedisKey(challengeId),
      JSON.stringify(record),
      "EX",
      EMAIL_CHANGE_OTP_TTL_SECONDS
    );

    await deps.notifications.sendOtp({
      channel: "email",
      recipient: newEmail,
      recipientMasked: newEmailMasked,
      purpose: "contact_change",
      code,
      expiresAt,
    });

    return reply.status(200).send({
      sent: true,
      challengeId,
      newEmailMasked,
      expiresAt: expiresAt.toISOString(),
      cooldownSeconds: EMAIL_CHANGE_OTP_COOLDOWN_SECONDS,
    });
  });

  app.post("/api/store/profile/email/verify-otp", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(CustomerEmailChangeVerifyOtpSchema, req.body, "Invalid verification code", true);
    const key = emailChangeRedisKey(body.challengeId);
    const [rawJson, ttl] = await Promise.all([deps.redis.get(key), deps.redis.ttl(key)]);
    if (!rawJson || ttl <= 0) {
      throw new AppError(422, "OTP_EXPIRED", "Verification code expired or was already used.");
    }

    const record = JSON.parse(rawJson) as PendingEmailChangeRecord;
    if (record.userId !== user.id) {
      throw new AppError(404, "OTP_INVALID_CHALLENGE", "Verification challenge not found.");
    }
    if (record.attempts >= EMAIL_CHANGE_OTP_MAX_ATTEMPTS) {
      await deps.redis.del(key);
      throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum verification attempts exceeded. Request a new code.");
    }

    const matched = await verifySecret(body.code, record.codeHash);
    if (!matched) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= EMAIL_CHANGE_OTP_MAX_ATTEMPTS) {
        await deps.redis.del(key);
        throw new AppError(429, "OTP_MAX_ATTEMPTS", "Maximum verification attempts exceeded. Request a new code.");
      }
      await deps.redis.set(
        key,
        JSON.stringify({ ...record, attempts: nextAttempts }),
        "EX",
        Math.max(1, ttl)
      );
      throw new AppError(401, "OTP_MISMATCH", "Invalid verification code.");
    }

    // Atomic single-use consumption via GETDEL prevents concurrent replay.
    const consumedJson = await deps.redis.getdel(key);
    if (!consumedJson) {
      throw new AppError(422, "OTP_ALREADY_USED", "Verification code has already been used.");
    }
    const consumed = JSON.parse(consumedJson) as PendingEmailChangeRecord;
    if (consumed.userId !== user.id) {
      throw new AppError(404, "OTP_INVALID_CHALLENGE", "Verification challenge not found.");
    }

    try {
      const updated = await deps.pool.query<CustomerUserRow>(
        `UPDATE auth_customer.users
         SET email_enc = $2,
             email_hmac = $3,
             email_masked = $4,
             email_verified = TRUE,
             updated_at = NOW()
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [user.id, consumed.newEmailEnc, consumed.newEmailHmac, consumed.newEmailMasked]
      );
      return reply.status(200).send(safeProfile(updated.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX));
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        throw new AppError(409, "EMAIL_UNAVAILABLE", "This email address cannot be used.");
      }
      throw err;
    }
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
    const body = parseOrThrow(AddressSchema.omit({ id: true }), req.body, "Invalid request payload", true);
    const id = `adr_${generateNonSequentialId(16)}`;
    const phone = normalizeIndonesianPhone(body.recipientPhone);

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const countRes = await client.query<{ cnt: string }>(
        "SELECT COUNT(*)::text AS cnt FROM commerce.customer_addresses WHERE user_id = $1",
        [user.id]
      );
      const shouldBeDefault = Boolean(body.isDefault) || Number(countRes.rows[0]?.cnt ?? "0") === 0;
      if (shouldBeDefault) {
        await client.query(
          "UPDATE commerce.customer_addresses SET is_default = FALSE, updated_at = NOW() WHERE user_id = $1 AND is_default = TRUE",
          [user.id]
        );
      }
      const res = await client.query<AddressRow>(
        `INSERT INTO commerce.customer_addresses (
           id, user_id, label, recipient_name_enc, recipient_phone_enc,
           province, city, district, postal_code, street_address_enc, courier_notes,
           latitude_enc, longitude_enc, is_default
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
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
          body.courierNotes?.trim() ? body.courierNotes.trim() : null,
          encryptPii(String(body.latitude), deps.env.PII_ENCRYPTION_KEY_HEX),
          encryptPii(String(body.longitude), deps.env.PII_ENCRYPTION_KEY_HEX),
          shouldBeDefault,
        ]
      );
      await client.query("COMMIT");
      return reply.status(201).send(decryptAddress(res.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX));
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch<{ Params: { addressId: string } }>("/api/store/addresses/:addressId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const patch = parseOrThrow(AddressPatchSchema, req.body, "Invalid request payload", true);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existingRes = await client.query<AddressRow>(
        "SELECT * FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [req.params.addressId, user.id]
      );
      const existing = existingRes.rows[0];
      if (!existing) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");

      if (patch.isDefault === true) {
        await client.query(
          "UPDATE commerce.customer_addresses SET is_default = FALSE, updated_at = NOW() WHERE user_id = $1 AND id <> $2 AND is_default = TRUE",
          [user.id, existing.id]
        );
      }

      const res = await client.query<AddressRow>(
        `UPDATE commerce.customer_addresses
         SET label = COALESCE($3, label),
             recipient_name_enc = COALESCE($4, recipient_name_enc),
             recipient_phone_enc = COALESCE($5, recipient_phone_enc),
             province = COALESCE($6, province),
             city = COALESCE($7, city),
             district = COALESCE($8, district),
             postal_code = COALESCE($9, postal_code),
             street_address_enc = COALESCE($10, street_address_enc),
             courier_notes = CASE WHEN $11::boolean THEN $12 ELSE courier_notes END,
             latitude_enc = COALESCE($13, latitude_enc),
             longitude_enc = COALESCE($14, longitude_enc),
             is_default = COALESCE($15, is_default),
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
          patch.courierNotes !== undefined,
          patch.courierNotes?.trim() ? patch.courierNotes.trim() : null,
          patch.latitude !== undefined
            ? encryptPii(String(patch.latitude), deps.env.PII_ENCRYPTION_KEY_HEX)
            : null,
          patch.longitude !== undefined
            ? encryptPii(String(patch.longitude), deps.env.PII_ENCRYPTION_KEY_HEX)
            : null,
          patch.isDefault ?? null,
        ]
      );
      await client.query("COMMIT");
      return decryptAddress(res.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // #19: Atomic one-click default delivery address switch (Anti-IDOR scoped)
  app.patch<{ Params: { addressId: string } }>("/api/store/addresses/:addressId/default", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const targetRes = await client.query<{ id: string }>(
        "SELECT id FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [req.params.addressId, user.id]
      );
      if (!targetRes.rows[0]) {
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
      }
      await client.query(
        "UPDATE commerce.customer_addresses SET is_default = FALSE, updated_at = NOW() WHERE user_id = $1 AND id <> $2 AND is_default = TRUE",
        [user.id, req.params.addressId]
      );
      const updated = await client.query<AddressRow>(
        "UPDATE commerce.customer_addresses SET is_default = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *",
        [req.params.addressId, user.id]
      );
      await client.query("COMMIT");
      return decryptAddress(updated.rows[0]!, deps.env.PII_ENCRYPTION_KEY_HEX);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.delete<{ Params: { addressId: string } }>("/api/store/addresses/:addressId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const del = await client.query<{ is_default: boolean }>(
        "DELETE FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2 RETURNING is_default",
        [req.params.addressId, user.id]
      );
      if ((del.rowCount ?? 0) === 0) {
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
      }
      if (del.rows[0]?.is_default) {
        await client.query(
          `WITH next_addr AS (
             SELECT id FROM commerce.customer_addresses
             WHERE user_id = $1
             ORDER BY created_at ASC, id ASC
             LIMIT 1
           )
           UPDATE commerce.customer_addresses ca
           SET is_default = TRUE, updated_at = NOW()
           FROM next_addr na
           WHERE ca.id = na.id`,
          [user.id]
        );
      }
      await client.query("COMMIT");
      return { deleted: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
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
        ...safeProfile(user, deps.env.PII_ENCRYPTION_KEY_HEX),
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
    parseOrThrow(DeleteAccountSchema, req.body, "Invalid request payload", true);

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
