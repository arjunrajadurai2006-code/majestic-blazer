-- ============================================================================
-- Rollback: database/migrations/20261211_permanent_product_deletion_preserve_orders.down.sql
-- Safety: Refuses to drop snapshot columns or restore NOT NULL if any
--         order_items rows have product_id IS NULL (products permanently deleted),
--         preventing silent destruction of historical order item snapshots.
-- ============================================================================

BEGIN;

-- Abort safely before altering constraints or dropping snapshot columns
DO $$
DECLARE
  orphaned_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO orphaned_count FROM order_items WHERE product_id IS NULL;
  IF orphaned_count > 0 THEN
    RAISE EXCEPTION 'Cannot roll back migration: % order_items row(s) have product_id IS NULL because products were permanently deleted. Rolling back would destroy historical order snapshots.', orphaned_count;
  END IF;
END $$;

ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_product_id_fkey;

ALTER TABLE order_items ALTER COLUMN product_id SET NOT NULL;

ALTER TABLE order_items
  ADD CONSTRAINT order_items_product_id_fkey
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION;

ALTER TABLE order_items
  DROP COLUMN IF EXISTS line_total,
  DROP COLUMN IF EXISTS tax_amount,
  DROP COLUMN IF EXISTS discount_amount,
  DROP COLUMN IF EXISTS image_url,
  DROP COLUMN IF EXISTS size,
  DROP COLUMN IF EXISTS sku,
  DROP COLUMN IF EXISTS product_slug,
  DROP COLUMN IF EXISTS product_name;

COMMIT;
