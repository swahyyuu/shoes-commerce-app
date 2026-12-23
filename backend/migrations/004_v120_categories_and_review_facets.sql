-- Alpha Universal Sneakers — v1.2.0 Wave 2 Additive Schema (004_v120_categories_and_review_facets.sql)
-- Expand-and-contract safe: zero destructive column drops or rewrites.

-- 1. Separate Fit (gender) from 8 Activity/Silhouette categories on commerce.products
ALTER TABLE commerce.products
  ADD COLUMN IF NOT EXISTS activity_category TEXT NOT NULL DEFAULT 'casual_lifestyle';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_products_activity_category'
      AND conrelid = 'commerce.products'::regclass
  ) THEN
    ALTER TABLE commerce.products
      ADD CONSTRAINT chk_products_activity_category
      CHECK (activity_category IN (
        'running',
        'hiking_trail',
        'casual_lifestyle',
        'court_tennis',
        'basketball_hightop',
        'skate_street',
        'boots',
        'slipon_clogs_sandals'
      ));
  END IF;
END
$$;

-- 2. Additive review facets (topics + media_urls) on commerce.reviews
ALTER TABLE commerce.reviews
  ADD COLUMN IF NOT EXISTS topics TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE commerce.reviews
  ADD COLUMN IF NOT EXISTS media_urls TEXT[] NOT NULL DEFAULT '{}'::text[];

-- 3. Safe filter & pagination indexes
CREATE INDEX IF NOT EXISTS idx_products_activity_category
  ON commerce.products (activity_category, gender, brand_origin)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_product_rating
  ON commerce.reviews (product_id, rating, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reviews_topics_gin
  ON commerce.reviews USING GIN (topics);
