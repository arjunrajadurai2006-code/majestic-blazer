-- ============================================================================
-- Migration: database/migrations/20261211_permanent_product_deletion_preserve_orders.sql
-- Description: Allows permanent deletion of products while strictly preserving
--              all historical order items, invoices, and payment records via
--              nullable product_id (ON DELETE SET NULL) and immutable item snapshots.
-- ============================================================================

BEGIN;

-- 1. Add immutable historical snapshot columns to order_items
-- Preserves existing live columns (product_image_url, color, material) while
-- ensuring full compatibility with image_url, discount_amount, tax_amount, and line_total.
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS product_name VARCHAR(200) NULL,
  ADD COLUMN IF NOT EXISTS product_slug VARCHAR(200) NULL,
  ADD COLUMN IF NOT EXISTS product_image_url VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS sku VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS size VARCHAR(20) NULL,
  ADD COLUMN IF NOT EXISTS color VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS material VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS image_url VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS line_total NUMERIC(10,2) NULL;

-- 2. Backfill historical snapshot fields for all existing order_items with a catalog link
UPDATE order_items oi
SET
  product_name = COALESCE(oi.product_name, src.product_name),
  product_slug = COALESCE(oi.product_slug, src.product_slug),
  sku = COALESCE(oi.sku, src.sku),
  size = COALESCE(oi.size, src.size),
  color = COALESCE(oi.color, src.color),
  material = COALESCE(oi.material, src.material),
  image_url = COALESCE(oi.image_url, oi.product_image_url, src.image_url),
  product_image_url = COALESCE(oi.product_image_url, oi.image_url, src.image_url),
  line_total = COALESCE(oi.line_total, ROUND(oi.quantity * oi.unit_price, 2))
FROM (
  SELECT
    oi2.id AS order_item_id,
    p.name AS product_name,
    p.slug AS product_slug,
    p.color,
    p.material,
    pv.sku,
    pv.size,
    (
      SELECT img.url
      FROM product_images img
      WHERE img.product_id = p.id
      ORDER BY img.is_primary DESC, img.sort_order ASC
      LIMIT 1
    ) AS image_url
  FROM order_items oi2
  LEFT JOIN product_variants pv ON pv.id = oi2.variant_id
  JOIN products p ON p.id = COALESCE(oi2.product_id, pv.product_id)
) AS src
WHERE oi.id = src.order_item_id;

-- Backfill rows whose product_id was already set to NULL (sync image_url <-> product_image_url and line_total)
UPDATE order_items
SET
  image_url = COALESCE(image_url, product_image_url),
  product_image_url = COALESCE(product_image_url, image_url),
  line_total = COALESCE(line_total, ROUND(quantity * unit_price, 2))
WHERE image_url IS DISTINCT FROM COALESCE(image_url, product_image_url)
   OR product_image_url IS DISTINCT FROM COALESCE(product_image_url, image_url)
   OR line_total IS NULL;

-- 3. Ensure order_items.product_id is nullable and its FK uses ON DELETE SET NULL
DO $$
DECLARE
  fk_record RECORD;
  col_not_null BOOLEAN;
  has_set_null_fk BOOLEAN;
BEGIN
  SELECT attnotnull INTO col_not_null
  FROM pg_attribute a
  JOIN pg_class rel ON rel.oid = a.attrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = current_schema()
    AND rel.relname = 'order_items'
    AND a.attname = 'product_id'
    AND NOT a.attisdropped;

  IF COALESCE(col_not_null, FALSE) THEN
    ALTER TABLE order_items ALTER COLUMN product_id DROP NOT NULL;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = current_schema()
      AND rel.relname = 'order_items'
      AND con.contype = 'f'
      AND att.attname = 'product_id'
      AND con.confdeltype = 'n'
  ) INTO has_set_null_fk;

  IF NOT has_set_null_fk THEN
    FOR fk_record IN
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
      WHERE nsp.nspname = current_schema()
        AND rel.relname = 'order_items'
        AND con.contype = 'f'
        AND att.attname = 'product_id'
    LOOP
      EXECUTE format('ALTER TABLE order_items DROP CONSTRAINT %I', fk_record.conname);
    END LOOP;

    ALTER TABLE order_items
      ADD CONSTRAINT order_items_product_id_fkey
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMIT;
