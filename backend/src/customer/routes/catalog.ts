import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  ActivityCategorySchema,
  BrandOriginSchema,
  GenderSchema,
  ReviewTopicSchema,
} from "@aus/shared/contracts";
import { getProductPriceRange } from "@aus/shared/utils/format";
import {
  AppError,
  buildProductPath,
  escapeLike,
  generateNonSequentialId,
  parseProductPathSlug,
  readPrivateWebp,
  sha256Hex,
  summarizeIp,
  type IRateLimitStoreAdapter,
  type IStorageAdapter,
} from "../../common/index.js";
import {
  computeCatalogFacetsFromRows,
  parseCatalogQuery,
} from "../list-filters.js";

const PAGE_SIZE = 12;

const SearchSuggestQuerySchema = z.object({
  q: z.string().trim().min(1).max(80),
});

const ProductReviewsQuerySchema = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  hasMedia: z.union([z.boolean(), z.string()]).optional(),
  topic: ReviewTopicSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(7),
});

const ImpressionBodySchema = z.object({
  surface: z.enum(["home", "catalog", "product_detail", "cart_add"]),
  genderCategory: GenderSchema.optional(),
  brandOrigin: BrandOriginSchema.optional(),
  productId: z.string().min(8).max(40).optional(),
  visitorSessionHash: z.string().min(8).max(64).optional(),
});

interface ProductRow {
  id: string;
  public_id_a: string;
  public_id_b: string;
  seo_slug: string;
  sku_base_code: string;
  name: string;
  brand: string;
  brand_origin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  activity_category: z.infer<typeof ActivityCategorySchema>;
  description: string;
  weight_grams: number;
  images_json: string[];
  compare_at_price_idr?: number | null;
  rating_avg: string | number;
  rating_count: number;
  archived_at: Date | null;
  is_draft?: boolean;
  deleted_at?: Date | null;
  created_at: Date;
}

interface VariantRow {
  id: string;
  product_id: string;
  colorway: string;
  size_eu: string | number;
  size_us: string;
  size_uk: string;
  size_cm: string;
  price_idr: string | number;
  sale_price_idr: string | number | null;
  stock_available: number;
  stock_reserved: number;
  low_stock_threshold: number;
}

interface ReviewRow {
  id: string;
  rating: number;
  comment: string;
  photos_json: string[];
  media_urls: string[] | null;
  topics: string[] | null;
  created_at: Date;
  author_name: string;
}

function parseBoolQuery(raw: unknown): unknown {
  if (typeof raw === "boolean") return raw;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return raw;
}

function formatVariant(v: VariantRow) {
  return {
    id: v.id,
    colorway: v.colorway,
    sizeEu: Number(v.size_eu),
    sizeUs: v.size_us,
    sizeUk: v.size_uk,
    sizeCm: v.size_cm,
    priceIdr: Number(v.price_idr),
    salePriceIdr: v.sale_price_idr !== null ? Number(v.sale_price_idr) : null,
    stockAvailable: v.stock_available,
    lowStockThreshold: v.low_stock_threshold,
  };
}

function formatProduct(p: ProductRow, variants: VariantRow[]) {
  const formattedVariants = variants.map(formatVariant);
  const { minPriceIdr, maxPriceIdr, hasPriceRange } = getProductPriceRange(formattedVariants);
  return {
    id: p.id,
    publicIds: { idA: p.public_id_a, idB: p.public_id_b },
    seoSlug: p.seo_slug,
    path: buildProductPath(p.brand_origin, p.seo_slug, p.public_id_a, p.public_id_b),
    skuBaseCode: p.sku_base_code,
    name: p.name,
    brand: p.brand,
    brandOrigin: p.brand_origin,
    gender: p.gender,
    activityCategory: p.activity_category ?? "casual_lifestyle",
    description: p.description,
    weightGrams: p.weight_grams,
    images: Array.isArray(p.images_json) ? p.images_json : [],
    compareAtPriceIdr:
      p.compare_at_price_idr !== null && p.compare_at_price_idr !== undefined
        ? Number(p.compare_at_price_idr)
        : null,
    ratingAvg: Number(p.rating_avg),
    ratingCount: p.rating_count,
    minPriceIdr,
    maxPriceIdr,
    hasPriceRange,
    archivedAt: p.archived_at ? p.archived_at.toISOString() : null,
    variants: formattedVariants,
  };
}

export interface CatalogRouteDeps {
  pool: Pool;
  rateLimiter: IRateLimitStoreAdapter;
  storage?: IStorageAdapter;
  catalogPerMin: number;
  searchPerMin: number;
}

export async function registerCatalogRoutes(
  app: FastifyInstance,
  deps: CatalogRouteDeps
): Promise<void> {
  // FR-01: Filterable catalog with multi-facet URL params and integer IDR sorting
  app.get("/api/store/catalog", async (req, reply) => {
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:cat:${ip}`, deps.catalogPerMin, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Catalog rate limit exceeded");
    }

    const rawQuery = (req.query ?? {}) as Record<string, unknown>;
    const q = parseCatalogQuery(rawQuery);

    const params: unknown[] = [];
    const conditions: string[] = [
      "p.archived_at IS NULL",
      "p.deleted_at IS NULL",
      "p.is_draft = FALSE",
    ];
    const variantConds: string[] = ["v.product_id = p.id", "v.is_active = TRUE"];

    if (q.origins.length > 0) {
      params.push(q.origins);
      conditions.push(`p.brand_origin = ANY($${params.length}::text[])`);
    }
    if (q.genders.length > 0) {
      params.push(q.genders);
      conditions.push(`p.gender = ANY($${params.length}::text[])`);
    }
    if (q.activityCategories.length > 0) {
      params.push(q.activityCategories);
      conditions.push(`p.activity_category = ANY($${params.length}::text[])`);
    }
    if (q.brands.length > 0) {
      params.push(q.brands.map((b) => b.toLowerCase().replace(/\s+/g, "-")));
      conditions.push(`LOWER(REPLACE(p.brand, ' ', '-')) = ANY($${params.length}::text[])`);
    }
    if (q.minRating !== undefined) {
      params.push(q.minRating);
      conditions.push(`p.rating_avg >= $${params.length}`);
    }
    if (q.q && q.q.length > 0) {
      params.push(q.q);
      const ftsIdx = params.length;
      params.push(escapeLike(q.q));
      const likeIdx = params.length;
      conditions.push(
        `(to_tsvector('simple', p.name || ' ' || p.brand || ' ' || p.sku_base_code) @@ plainto_tsquery('simple', $${ftsIdx})
          OR p.name ILIKE '%' || $${likeIdx} || '%' ESCAPE '\\'
          OR p.brand ILIKE '%' || $${likeIdx} || '%' ESCAPE '\\')`
      );
    }

    if (q.sizesEu.length > 0) {
      params.push(q.sizesEu);
      variantConds.push(`v.size_eu = ANY($${params.length}::numeric[])`);
    }
    if (q.colorway) {
      params.push(escapeLike(q.colorway));
      variantConds.push(`LOWER(v.colorway) LIKE '%' || LOWER($${params.length}) || '%' ESCAPE '\\'`);
    }
    if (q.priceMin !== undefined) {
      params.push(q.priceMin);
      variantConds.push(`COALESCE(v.sale_price_idr, v.price_idr) >= $${params.length}`);
    }
    if (q.priceMax !== undefined) {
      params.push(q.priceMax);
      variantConds.push(`COALESCE(v.sale_price_idr, v.price_idr) <= $${params.length}`);
    }
    if (q.inStockOnly) {
      variantConds.push("v.stock_available > 0");
    }
    if (q.onSaleOnly) {
      variantConds.push("v.sale_price_idr IS NOT NULL AND v.sale_price_idr < v.price_idr");
    }

    if (variantConds.length > 2) {
      conditions.push(`EXISTS (SELECT 1 FROM commerce.product_variants v WHERE ${variantConds.join(" AND ")})`);
    }

    const whereSql = conditions.join(" AND ");
    const orderSql =
      q.sort === "price_asc"
        ? "min_price_idr ASC, p.created_at DESC"
        : q.sort === "price_desc"
          ? "min_price_idr DESC, p.created_at DESC"
          : q.sort === "rating_desc"
            ? "p.rating_avg DESC, p.rating_count DESC, p.created_at DESC"
            : "p.created_at DESC";

    // Base query for disjunctive faceted counts (applies search query q if set, leaves facet dimensions disjunctive)
    const facetParams: unknown[] = [];
    const facetConds = ["p.archived_at IS NULL", "p.deleted_at IS NULL", "p.is_draft = FALSE"];
    if (q.q && q.q.length > 0) {
      facetParams.push(q.q);
      facetParams.push(escapeLike(q.q));
      facetConds.push(
        `(to_tsvector('simple', p.name || ' ' || p.brand || ' ' || p.sku_base_code) @@ plainto_tsquery('simple', $1)
          OR p.name ILIKE '%' || $2 || '%' ESCAPE '\\'
          OR p.brand ILIKE '%' || $2 || '%' ESCAPE '\\')`
      );
    }

    const countRes = await deps.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM commerce.products p WHERE ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;

    const pageSize = q.pageSize ?? PAGE_SIZE;
    const offset = (q.page - 1) * pageSize;
    const listParams = [...params, pageSize, offset];
    const [productsRes, facetProductsRes] = await Promise.all([
      deps.pool.query<ProductRow & { min_price_idr: string }>(
        `SELECT p.*,
                COALESCE((
                  SELECT MIN(COALESCE(pv.sale_price_idr, pv.price_idr))
                  FROM commerce.product_variants pv
                  WHERE pv.product_id = p.id AND pv.is_active = TRUE
                ), 0)::bigint AS min_price_idr
         FROM commerce.products p
         WHERE ${whereSql}
         ORDER BY ${orderSql}
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      ),
      deps.pool.query<{
        id: string;
        brand_origin: "local" | "imported";
        gender: "men" | "women" | "unisex" | "kids";
        activity_category: z.infer<typeof ActivityCategorySchema>;
        brand: string;
        rating_avg: string | number;
      }>(
        `SELECT p.id, p.brand_origin, p.gender, p.activity_category, p.brand, p.rating_avg
         FROM commerce.products p
         WHERE ${facetConds.join(" AND ")}`,
        facetParams
      ),
    ]);

    const allVariantProductIds = Array.from(
      new Set([
        ...productsRes.rows.map((p) => p.id),
        ...facetProductsRes.rows.map((p) => p.id),
      ])
    );
    const variantsByProduct = new Map<string, VariantRow[]>();
    if (allVariantProductIds.length > 0) {
      const variantsRes = await deps.pool.query<VariantRow>(
        `SELECT * FROM commerce.product_variants
         WHERE product_id = ANY($1::text[]) AND is_active = TRUE
         ORDER BY created_at ASC, colorway ASC, size_eu ASC`,
        [allVariantProductIds]
      );
      for (const v of variantsRes.rows) {
        const bucket = variantsByProduct.get(v.product_id) ?? [];
        bucket.push(v);
        variantsByProduct.set(v.product_id, bucket);
      }
    }

    const facets = computeCatalogFacetsFromRows(
      facetProductsRes.rows.map((p) => ({
        brandOrigin: p.brand_origin,
        gender: p.gender,
        activityCategory: p.activity_category ?? "casual_lifestyle",
        brand: p.brand,
        ratingAvg: Number(p.rating_avg),
        variants: (variantsByProduct.get(p.id) ?? []).map((v) => ({
          sizeEu: Number(v.size_eu),
          colorway: v.colorway,
          priceIdr: Number(v.price_idr),
          salePriceIdr: v.sale_price_idr !== null ? Number(v.sale_price_idr) : null,
          stockAvailable: v.stock_available,
        })),
      })),
      q
    );

    return {
      items: productsRes.rows.map((p) => formatProduct(p, variantsByProduct.get(p.id) ?? [])),
      facets,
      pagination: {
        page: q.page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  });

  // FR-01: Strict Two-Layer Product Detail lookup (/:origin/:seoSlug-:idA-:idB)
  app.get<{ Params: { origin: string; slugWithIds: string } }>(
    "/api/store/products/:origin/:slugWithIds",
    async (req, reply) => {
      const ip = summarizeIp(req.ip);
      const limit = await deps.rateLimiter.consume(`rl:prod:${ip}`, deps.catalogPerMin, 60);
      if (!limit.allowed) {
        reply.header("Retry-After", String(limit.retryAfterSeconds));
        throw new AppError(429, "RATE_LIMITED", "Product lookup rate limit exceeded");
      }

      const originParsed = BrandOriginSchema.safeParse(req.params.origin);
      const slugParsed = parseProductPathSlug(req.params.slugWithIds);
      if (!originParsed.success || !slugParsed) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      const prodRes = await deps.pool.query<ProductRow>(
        `SELECT * FROM commerce.products
         WHERE brand_origin = $1
           AND seo_slug = $2
           AND public_id_a = $3
           AND public_id_b = $4
         LIMIT 1`,
        [originParsed.data, slugParsed.seoSlug, slugParsed.idA, slugParsed.idB]
      );
      const product = prodRes.rows[0];
      if (!product || product.deleted_at || product.is_draft) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      const reviewQueryParsed = ProductReviewsQuerySchema.safeParse(req.query ?? {});
      const rq = reviewQueryParsed.success
        ? reviewQueryParsed.data
        : { rating: undefined, hasMedia: undefined, topic: undefined, page: 1, pageSize: 7 };
      const hasMediaOnly = rq.hasMedia !== undefined ? parseBoolQuery(rq.hasMedia) === true : false;

      const revParams: unknown[] = [product.id];
      const revConds: string[] = ["r.product_id = $1"];
      if (rq.rating !== undefined) {
        revParams.push(rq.rating);
        revConds.push(`r.rating = $${revParams.length}`);
      }
      if (hasMediaOnly) {
        revConds.push(
          "(COALESCE(array_length(r.media_urls, 1), 0) > 0 OR jsonb_array_length(COALESCE(r.photos_json, '[]'::jsonb)) > 0)"
        );
      }
      if (rq.topic) {
        revParams.push(rq.topic);
        revConds.push(`$${revParams.length} = ANY(r.topics)`);
      }
      const revWhere = revConds.join(" AND ");
      const revOffset = (rq.page - 1) * rq.pageSize;

      const [variantsRes, breakdownRes, revCountRes, reviewsRes] = await Promise.all([
        deps.pool.query<VariantRow>(
          "SELECT * FROM commerce.product_variants WHERE product_id = $1 AND is_active = TRUE ORDER BY created_at ASC, colorway ASC, size_eu ASC",
          [product.id]
        ),
        deps.pool.query<{ rating: number; count: number }>(
          `SELECT rating, COUNT(*)::int AS count
           FROM commerce.reviews
           WHERE product_id = $1
           GROUP BY rating`,
          [product.id]
        ),
        deps.pool.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM commerce.reviews r WHERE ${revWhere}`,
          revParams
        ),
        deps.pool.query<ReviewRow>(
          `SELECT r.id, r.rating, r.comment, r.photos_json, r.media_urls, r.topics, r.created_at,
                  COALESCE(u.full_name, 'Verified Buyer') AS author_name
           FROM commerce.reviews r
           LEFT JOIN auth_customer.users u ON u.id = r.user_id
           WHERE ${revWhere}
           ORDER BY r.created_at DESC
           LIMIT $${revParams.length + 1} OFFSET $${revParams.length + 2}`,
          [...revParams, rq.pageSize, revOffset]
        ),
      ]);

      const starCounts: Record<"1" | "2" | "3" | "4" | "5", number> = {
        "1": 0,
        "2": 0,
        "3": 0,
        "4": 0,
        "5": 0,
      };
      let totalAllReviews = 0;
      for (const row of breakdownRes.rows) {
        const key = String(row.rating) as "1" | "2" | "3" | "4" | "5";
        if (key in starCounts) {
          starCounts[key] = row.count;
          totalAllReviews += row.count;
        }
      }
      const filteredReviewsTotal = revCountRes.rows[0]?.total ?? 0;

      // Lightweight anonymized page impression event
      const dayKey = new Date().toISOString().slice(0, 10);
      const visitorHash = sha256Hex(`${dayKey}:${ip}:${String(req.headers["user-agent"] ?? "")}`).slice(0, 24);
      await deps.pool.query(
        `INSERT INTO commerce.page_impressions (
           id, surface, gender_category, brand_origin, product_id, visitor_session_hash
         ) VALUES ($1,'product_detail',$2,$3,$4,$5)`,
        [
          `imp_${generateNonSequentialId(16)}`,
          product.gender,
          product.brand_origin,
          product.id,
          visitorHash,
        ]
      );

      return {
        ...formatProduct(product, variantsRes.rows),
        unavailable: product.archived_at !== null,
        reviewsBreakdown: {
          total: totalAllReviews,
          counts: starCounts,
        },
        reviewsPagination: {
          page: rq.page,
          pageSize: rq.pageSize,
          total: filteredReviewsTotal,
          totalPages: Math.max(1, Math.ceil(filteredReviewsTotal / rq.pageSize)),
        },
        reviews: reviewsRes.rows.map((r) => {
          const mediaUrls =
            Array.isArray(r.media_urls) && r.media_urls.length > 0
              ? r.media_urls
              : Array.isArray(r.photos_json)
                ? r.photos_json
                : [];
          return {
            id: r.id,
            rating: r.rating,
            comment: r.comment,
            photos: mediaUrls,
            mediaUrls,
            topics: Array.isArray(r.topics) ? r.topics : [],
            authorName: r.author_name,
            verified: true,
            createdAt: r.created_at.toISOString(),
          };
        }),
      };
    }
  );

  // FR-02: Parameterized PostgreSQL FTS quick-complete search autocomplete
  app.get("/api/store/search/suggest", async (req, reply) => {
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:srch:${ip}`, deps.searchPerMin, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Search rate limit exceeded");
    }

    const parsed = SearchSuggestQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        422,
        "INVALID_SEARCH",
        parsed.error.issues[0]?.message ?? "Invalid search query"
      );
    }
    const term = parsed.data.q;
    if (term.length < 2) {
      return { products: [], brands: [], shortcuts: [] };
    }

    const res = await deps.pool.query<ProductRow & { min_price_idr: string }>(
      `SELECT p.*,
              COALESCE((
                SELECT MIN(COALESCE(pv.sale_price_idr, pv.price_idr))
                FROM commerce.product_variants pv
                WHERE pv.product_id = p.id AND pv.is_active = TRUE
              ), 0)::bigint AS min_price_idr
       FROM commerce.products p
       WHERE p.archived_at IS NULL
         AND p.deleted_at IS NULL
         AND p.is_draft = FALSE
         AND (
           to_tsvector('simple', p.name || ' ' || p.brand || ' ' || p.sku_base_code) @@ plainto_tsquery('simple', $1)
           OR p.name ILIKE '%' || $2 || '%' ESCAPE '\\'
           OR p.brand ILIKE '%' || $2 || '%' ESCAPE '\\'
         )
       ORDER BY p.rating_avg DESC, p.rating_count DESC
       LIMIT 8`,
      [term, escapeLike(term)]
    );

    const brands = [...new Set(res.rows.map((r) => r.brand))].slice(0, 4);
    const shortcuts = [
      ...new Set(res.rows.map((r) => `${r.brand_origin}:${r.gender}`)),
    ]
      .slice(0, 3)
      .map((pair) => {
        const [origin, gender] = pair.split(":");
        return { origin, gender, href: `/catalog?origin=${origin}&gender=${gender}` };
      });

    return {
      products: res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        brand: r.brand,
        brandOrigin: r.brand_origin,
        gender: r.gender,
        minPriceIdr: Number(r.min_price_idr),
        image: Array.isArray(r.images_json) ? (r.images_json[0] ?? null) : null,
        path: buildProductPath(r.brand_origin, r.seo_slug, r.public_id_a, r.public_id_b),
      })),
      brands,
      shortcuts,
    };
  });

  // FR-22 / v1.8.0 FR-180-10: Public active flash sale metadata for live countdown & homepage strip
  app.get("/api/store/flash-sales/active", async () => {
    const res = await deps.pool.query<{
      id: string;
      promo_slug: string | null;
      title: string;
      banner_subtitle: string;
      subtitle: string | null;
      promo_banner_url: string | null;
      banner_url: string | null;
      pricing_mode: string | null;
      per_customer_limit: number | null;
      discount_percent: number;
      starts_at: Date;
      ends_at: Date;
      status: string;
      target_product_ids_json: string[];
    }>(
      `SELECT id, promo_slug, title, banner_subtitle, subtitle, promo_banner_url, banner_url,
              pricing_mode, per_customer_limit, discount_percent,
              starts_at, ends_at, status, target_product_ids_json
       FROM commerce.flash_sales
       WHERE status = 'active'
         AND COALESCE(is_draft, FALSE) = FALSE
         AND COALESCE(show_on_homepage, TRUE) = TRUE
         AND paused_at IS NULL
         AND starts_at <= NOW()
         AND ends_at > NOW()
       ORDER BY ends_at ASC
       LIMIT 1`
    );
    const row = res.rows[0];
    if (!row) return { flashSale: null };
    const itemRes = await deps.pool.query<{
      product_id: string;
      promo_price_idr: string | null;
      discount_percent: number | null;
      name: string;
      brand: string;
      brand_origin: "local" | "imported";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      images_json: string[];
      regular_price_idr: string;
      pairs_left: number;
    }>(
      `SELECT fsi.product_id, fsi.promo_price_idr::text, fsi.discount_percent,
              p.name, p.brand, p.brand_origin, p.seo_slug, p.public_id_a, p.public_id_b, p.images_json,
              COALESCE((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::bigint::text AS regular_price_idr,
              COALESCE((SELECT SUM(v.stock_available) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::int AS pairs_left
       FROM commerce.flash_sale_items fsi
       JOIN commerce.products p ON p.id = fsi.product_id
       WHERE fsi.flash_sale_id = $1
         AND p.deleted_at IS NULL
         AND p.archived_at IS NULL
       ORDER BY fsi.created_at ASC`,
      [row.id]
    );
    return {
      flashSale: {
        id: row.id,
        promoSlug: row.promo_slug,
        title: row.title,
        subtitle: row.subtitle ?? row.banner_subtitle,
        bannerSubtitle: row.subtitle ?? row.banner_subtitle,
        promoBannerUrl: row.promo_banner_url ?? row.banner_url ?? null,
        pricingMode: row.pricing_mode ?? "uniform_percent",
        perCustomerLimit: row.per_customer_limit ?? null,
        discountPercent: row.discount_percent,
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at.toISOString(),
        status: row.status,
        targetProductIds: Array.isArray(row.target_product_ids_json)
          ? row.target_product_ids_json
          : [],
        items: itemRes.rows.map((it) => {
          const regularPriceIdr = Number(it.regular_price_idr);
          const discountPct = it.discount_percent ?? row.discount_percent;
          const promoPriceIdr = it.promo_price_idr
            ? Number(it.promo_price_idr)
            : Math.round((regularPriceIdr * (100 - discountPct)) / 100);
          return {
            productId: it.product_id,
            name: it.name,
            brand: it.brand,
            image: Array.isArray(it.images_json) ? (it.images_json[0] ?? null) : null,
            path: buildProductPath(it.brand_origin, it.seo_slug, it.public_id_a, it.public_id_b),
            regularPriceIdr,
            promoPriceIdr,
            discountPercent: discountPct,
            pairsLeft: it.pairs_left,
          };
        }),
      },
    };
  });

  // Public /promo/:slug landing endpoint (never exposes drafts/cancelled)
  app.get<{ Params: { slug: string } }>("/api/store/flash-sales/:slug", async (req) => {
    const slug = (req.params.slug ?? "").trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new AppError(404, "FLASH_SALE_NOT_FOUND", "Promotion not found");
    }
    const res = await deps.pool.query<{
      id: string;
      promo_slug: string;
      title: string;
      banner_subtitle: string;
      subtitle: string | null;
      promo_banner_url: string | null;
      banner_url: string | null;
      pricing_mode: string | null;
      per_customer_limit: number | null;
      discount_percent: number;
      starts_at: Date;
      ends_at: Date;
      status: string;
      paused_at: Date | null;
      target_product_ids_json: string[];
    }>(
      `SELECT id, promo_slug, title, banner_subtitle, subtitle, promo_banner_url, banner_url,
              pricing_mode, per_customer_limit, discount_percent,
              starts_at, ends_at, status, paused_at, target_product_ids_json
       FROM commerce.flash_sales
       WHERE LOWER(promo_slug) = $1
         AND COALESCE(is_draft, FALSE) = FALSE
         AND status <> 'cancelled'
       LIMIT 1`,
      [slug]
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, "FLASH_SALE_NOT_FOUND", "Promotion not found");
    }
    const itemRes = await deps.pool.query<{
      product_id: string;
      promo_price_idr: string | null;
      discount_percent: number | null;
      name: string;
      brand: string;
      brand_origin: "local" | "imported";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      images_json: string[];
      regular_price_idr: string;
      pairs_left: number;
    }>(
      `SELECT fsi.product_id, fsi.promo_price_idr::text, fsi.discount_percent,
              p.name, p.brand, p.brand_origin, p.seo_slug, p.public_id_a, p.public_id_b, p.images_json,
              COALESCE((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::bigint::text AS regular_price_idr,
              COALESCE((SELECT SUM(v.stock_available) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::int AS pairs_left
       FROM commerce.flash_sale_items fsi
       JOIN commerce.products p ON p.id = fsi.product_id
       WHERE fsi.flash_sale_id = $1
         AND p.deleted_at IS NULL
         AND p.archived_at IS NULL
       ORDER BY fsi.created_at ASC`,
      [row.id]
    );
    const nowMs = Date.now();
    const isLive =
      row.status === "active" &&
      !row.paused_at &&
      row.starts_at.getTime() <= nowMs &&
      row.ends_at.getTime() > nowMs;
    return {
      flashSale: {
        id: row.id,
        promoSlug: row.promo_slug,
        title: row.title,
        subtitle: row.subtitle ?? row.banner_subtitle,
        promoBannerUrl: row.promo_banner_url ?? row.banner_url ?? null,
        pricingMode: row.pricing_mode ?? "uniform_percent",
        perCustomerLimit: row.per_customer_limit ?? null,
        discountPercent: row.discount_percent,
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at.toISOString(),
        status: row.paused_at ? "paused" : isLive ? "live" : row.status,
        isLive,
        items: itemRes.rows.map((it) => {
          const regularPriceIdr = Number(it.regular_price_idr);
          const discountPct = it.discount_percent ?? row.discount_percent;
          const promoPriceIdr = it.promo_price_idr
            ? Number(it.promo_price_idr)
            : Math.round((regularPriceIdr * (100 - discountPct)) / 100);
          return {
            productId: it.product_id,
            name: it.name,
            brand: it.brand,
            image: Array.isArray(it.images_json) ? (it.images_json[0] ?? null) : null,
            path: buildProductPath(it.brand_origin, it.seo_slug, it.public_id_a, it.public_id_b),
            regularPriceIdr,
            promoPriceIdr,
            discountPercent: discountPct,
            pairsLeft: it.pairs_left,
          };
        }),
      },
    };
  });

  // Public WebP Product Image streaming (safe UUID filename check + nosniff)
  app.get<{ Params: { filename: string } }>(
    "/api/store/products/images/:filename",
    async (req, reply) => {
      if (!deps.storage || !/^[0-9a-f-]{36}\.webp$/i.test(req.params.filename)) {
        throw new AppError(404, "IMAGE_NOT_FOUND", "Product image not found");
      }
      const bytes = await readPrivateWebp(deps.storage, `products/${req.params.filename}`);
      return reply
        .header("Content-Type", "image/webp")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "public, max-age=3600")
        .send(bytes);
    }
  );

  // Public WebP Promo Banner streaming (safe UUID filename check + nosniff)
  app.get<{ Params: { filename: string } }>(
    "/api/store/flash-sales/banners/:filename",
    async (req, reply) => {
      if (!deps.storage || !/^[0-9a-f-]{36}\.webp$/i.test(req.params.filename)) {
        throw new AppError(404, "BANNER_NOT_FOUND", "Banner not found");
      }
      const bytes = await readPrivateWebp(deps.storage, `banners/${req.params.filename}`);
      return reply
        .header("Content-Type", "image/webp")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "public, max-age=3600")
        .send(bytes);
    }
  );

  // Public featured verified buyer reviews for storefront Customer Experience deck (PRIV-120-01: zero city/region projection)
  app.get("/api/store/reviews/featured", async () => {
    const res = await deps.pool.query<{
      id: string;
      rating: number;
      comment: string;
      created_at: Date;
      author_name: string;
      product_id: string;
      product_name: string;
      brand_origin: "local" | "imported";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      images_json: string[];
    }>(
      `SELECT r.id, r.rating, r.comment, r.created_at,
              COALESCE(u.full_name, 'Verified Buyer') AS author_name,
              p.id AS product_id, p.name AS product_name,
              p.brand_origin, p.seo_slug, p.public_id_a, p.public_id_b,
              p.images_json
       FROM commerce.reviews r
       JOIN commerce.products p ON p.id = r.product_id
       LEFT JOIN auth_customer.users u ON u.id = r.user_id
       WHERE p.archived_at IS NULL
         AND p.deleted_at IS NULL
         AND p.is_draft = FALSE
       ORDER BY r.rating DESC, r.created_at DESC
       LIMIT 5`
    );
    return {
      reviews: res.rows.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        author: r.author_name,
        dateIso: r.created_at.toISOString(),
        verified: true,
        productId: r.product_id,
        productName: r.product_name,
        productImage: Array.isArray(r.images_json) ? (r.images_json[0] ?? null) : null,
        productPath: buildProductPath(r.brand_origin, r.seo_slug, r.public_id_a, r.public_id_b),
      })),
    };
  });

  // FR-01: First-party anonymized page impression tracking
  app.post("/api/store/impressions", async (req, reply) => {
    const parsed = ImpressionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid impression");
    }
    const dayKey = new Date().toISOString().slice(0, 10);
    const visitorHash =
      parsed.data.visitorSessionHash ??
      sha256Hex(`${dayKey}:${summarizeIp(req.ip)}:${String(req.headers["user-agent"] ?? "")}`).slice(0, 24);

    const id = `imp_${generateNonSequentialId(16)}`;
    await deps.pool.query(
      `INSERT INTO commerce.page_impressions (
         id, surface, gender_category, brand_origin, product_id, visitor_session_hash
       ) VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        id,
        parsed.data.surface,
        parsed.data.genderCategory ?? null,
        parsed.data.brandOrigin ?? null,
        parsed.data.productId ?? null,
        visitorHash,
      ]
    );
    return reply.status(201).send({ id });
  });
}
