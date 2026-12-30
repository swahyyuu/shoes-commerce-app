import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { NonSequentialIdSchema } from "@aus/shared/contracts";
import { AppError, buildProductPath, generateNonSequentialId } from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";

const WishlistAddSchema = z.object({
  productId: NonSequentialIdSchema,
});

const BackInStockAddSchema = z.object({
  variantId: NonSequentialIdSchema,
});

export async function registerWishlistRoutes(
  app: FastifyInstance,
  deps: { pool: Pool; realm: CustomerAuthRealm }
): Promise<void> {
  // FR-21: Wishlist CRUD (strictly customer-scoped)
  app.get("/api/store/wishlist", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<{
      id: string;
      product_id: string;
      created_at: Date;
      name: string;
      brand: string;
      brand_origin: "local" | "imported";
      gender: "men" | "women" | "unisex" | "kids";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      images_json: string[];
      min_price_idr: string;
    }>(
      `SELECT w.id, w.product_id, w.created_at,
              p.name, p.brand, p.brand_origin, p.gender, p.seo_slug,
              p.public_id_a, p.public_id_b, p.images_json,
              COALESCE((
                SELECT MIN(COALESCE(pv.sale_price_idr, pv.price_idr))
                FROM commerce.product_variants pv WHERE pv.product_id = p.id AND pv.is_active = TRUE
              ), 0)::bigint AS min_price_idr
       FROM commerce.wishlists w
       JOIN commerce.products p ON p.id = w.product_id
       WHERE w.user_id = $1 AND p.archived_at IS NULL
       ORDER BY w.created_at DESC`,
      [user.id]
    );
    return {
      items: res.rows.map((r) => ({
        id: r.id,
        productId: r.product_id,
        name: r.name,
        brand: r.brand,
        brandOrigin: r.brand_origin,
        gender: r.gender,
        minPriceIdr: Number(r.min_price_idr),
        image: Array.isArray(r.images_json) ? (r.images_json[0] ?? null) : null,
        path: buildProductPath(r.brand_origin, r.seo_slug, r.public_id_a, r.public_id_b),
        createdAt: r.created_at.toISOString(),
      })),
    };
  });

  app.post("/api/store/wishlist", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = WishlistAddSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid productId");
    }

    const prod = await deps.pool.query<{ id: string }>(
      "SELECT id FROM commerce.products WHERE id = $1 AND archived_at IS NULL LIMIT 1",
      [parsed.data.productId]
    );
    if (!prod.rows[0]) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    }

    const id = `wsh_${generateNonSequentialId(16)}`;
    const res = await deps.pool.query<{ id: string; product_id: string; created_at: Date }>(
      `INSERT INTO commerce.wishlists (id, user_id, product_id)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id, product_id) DO UPDATE SET product_id = EXCLUDED.product_id
       RETURNING id, product_id, created_at`,
      [id, user.id, parsed.data.productId]
    );
    return reply.status(201).send({
      id: res.rows[0]!.id,
      productId: res.rows[0]!.product_id,
      createdAt: res.rows[0]!.created_at.toISOString(),
    });
  });

  app.delete<{ Params: { wishlistId: string } }>("/api/store/wishlist/:wishlistId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query(
      "DELETE FROM commerce.wishlists WHERE id = $1 AND user_id = $2",
      [req.params.wishlistId, user.id]
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, "WISHLIST_NOT_FOUND", "Wishlist item not found");
    }
    return { deleted: true };
  });

  // FR-21: Back-in-stock EU size alerts (only allowed when stock_available === 0)
  app.get("/api/store/alerts/back-in-stock", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<{
      id: string;
      variant_id: string;
      notified_at: Date | null;
      created_at: Date;
      colorway: string;
      size_eu: string | number;
      product_name: string;
    }>(
      `SELECT a.id, a.variant_id, a.notified_at, a.created_at,
              v.colorway, v.size_eu, p.name AS product_name
       FROM commerce.back_in_stock_alerts a
       JOIN commerce.product_variants v ON v.id = a.variant_id
       JOIN commerce.products p ON p.id = v.product_id
       WHERE a.user_id = $1
       ORDER BY a.created_at DESC`,
      [user.id]
    );
    return {
      alerts: res.rows.map((r) => ({
        id: r.id,
        variantId: r.variant_id,
        productName: r.product_name,
        colorway: r.colorway,
        sizeEu: Number(r.size_eu),
        notifiedAt: r.notified_at ? r.notified_at.toISOString() : null,
        createdAt: r.created_at.toISOString(),
      })),
    };
  });

  app.post("/api/store/alerts/back-in-stock", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = BackInStockAddSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid variantId");
    }

    const vRes = await deps.pool.query<{ id: string; stock_available: number; is_active: boolean }>(
      "SELECT id, stock_available, is_active FROM commerce.product_variants WHERE id = $1 LIMIT 1",
      [parsed.data.variantId]
    );
    const variant = vRes.rows[0];
    if (!variant) {
      throw new AppError(404, "VARIANT_NOT_FOUND", "Product variant not found");
    }
    if (!variant.is_active) {
      throw new AppError(409, "VARIANT_INACTIVE", "This color option is no longer available.");
    }
    if (variant.stock_available > 0) {
      throw new AppError(
        422,
        "VARIANT_IN_STOCK",
        "Back-in-stock alerts are only available for out-of-stock sizes"
      );
    }

    const id = `bis_${generateNonSequentialId(16)}`;
    const res = await deps.pool.query<{ id: string; variant_id: string; created_at: Date }>(
      `INSERT INTO commerce.back_in_stock_alerts (id, user_id, variant_id)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id, variant_id) DO UPDATE SET notified_at = NULL
       RETURNING id, variant_id, created_at`,
      [id, user.id, variant.id]
    );
    return reply.status(201).send({
      id: res.rows[0]!.id,
      variantId: res.rows[0]!.variant_id,
      createdAt: res.rows[0]!.created_at.toISOString(),
    });
  });

  app.delete<{ Params: { alertId: string } }>("/api/store/alerts/back-in-stock/:alertId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query(
      "DELETE FROM commerce.back_in_stock_alerts WHERE id = $1 AND user_id = $2",
      [req.params.alertId, user.id]
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, "ALERT_NOT_FOUND", "Back-in-stock alert not found");
    }
    return { deleted: true };
  });
}
