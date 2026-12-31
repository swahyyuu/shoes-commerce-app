import { z } from "zod";
import {
  ActivityCategorySchema,
  BrandOriginSchema,
  GenderSchema,
  IdrIntSchema,
  NonSequentialIdSchema,
  PublicProductIdPairSchema,
} from "./common.js";

export const ProductVariantSchema = z.object({
  id: NonSequentialIdSchema,
  colorway: z.string().min(1).max(60),
  sizeEu: z.number().min(35).max(48),
  sizeUs: z.string().min(1).max(10),
  sizeUk: z.string().min(1).max(10),
  sizeCm: z.string().min(1).max(10),
  priceIdr: IdrIntSchema.positive(),
  salePriceIdr: IdrIntSchema.positive().nullable().optional(),
  stockAvailable: z.number().int().nonnegative(),
  stockReserved: z.number().int().nonnegative().default(0),
  lowStockThreshold: z.number().int().nonnegative().default(5),
  sku: z.string().trim().max(60).optional(),
});

export const ProductSchema = z.object({
  id: NonSequentialIdSchema,
  publicIds: PublicProductIdPairSchema,
  seoSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  skuBaseCode: z.string().min(3).max(40),
  name: z.string().min(2).max(120),
  brand: z.string().min(2).max(60),
  brandOrigin: BrandOriginSchema,
  gender: GenderSchema,
  activityCategory: ActivityCategorySchema.default("casual_lifestyle"),
  description: z.string().min(10).max(2000),
  weightGrams: z.number().int().min(100).max(5000),
  images: z.array(z.string().min(1)).max(6).default([]),
  compareAtPriceIdr: IdrIntSchema.positive().nullable().optional(),
  ratingAvg: z.number().min(0).max(5).default(0),
  ratingCount: z.number().int().nonnegative().default(0),
  minPriceIdr: IdrIntSchema.nonnegative().optional(),
  maxPriceIdr: IdrIntSchema.nonnegative().optional(),
  hasPriceRange: z.boolean().optional(),
  variants: z.array(ProductVariantSchema).min(1),
  archivedAt: z.string().datetime().nullable().optional(),
});

export const CatalogFilterQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  origin: BrandOriginSchema.optional(),
  gender: GenderSchema.optional(),
  activityCategory: ActivityCategorySchema.optional(),
  brand: z.string().trim().max(60).optional(),
  sizeEu: z.coerce.number().min(35).max(48).optional(),
  colorway: z.string().trim().max(60).optional(),
  priceMin: z.coerce.number().int().nonnegative().optional(),
  priceMax: z.coerce.number().int().nonnegative().optional(),
  minRating: z.coerce.number().int().min(1).max(5).optional(),
  inStockOnly: z.coerce.boolean().optional(),
  onSaleOnly: z.coerce.boolean().optional(),
  sort: z.enum(["newest", "price_asc", "price_desc", "rating_desc"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(12),
});

export type ProductVariant = z.infer<typeof ProductVariantSchema>;
export type Product = z.infer<typeof ProductSchema>;
export type CatalogFilterQuery = z.infer<typeof CatalogFilterQuerySchema>;
