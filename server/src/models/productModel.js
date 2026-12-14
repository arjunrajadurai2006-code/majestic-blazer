import { pool } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { runInTransaction } from '../utils/transaction.js';

const LIST_COLUMNS = `p.id, p.name, p.slug, p.description, p.color, p.material, p.fit,
  p.sale_price, p.original_price,
  p.is_purchasable, p.is_featured, p.is_active, p.created_at,
  c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
  img.url AS image_url,
  COALESCE(rev.avg_rating, 5.0) AS avg_rating,
  COALESCE(rev.reviews_count, 0) AS reviews_count`;

const LIST_JOINS = `FROM products p
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN LATERAL (
    SELECT url FROM product_images i
    WHERE i.product_id = p.id
    ORDER BY i.is_primary DESC, i.sort_order
    LIMIT 1
  ) img ON true
  LEFT JOIN (
    SELECT product_id, AVG(rating) AS avg_rating, COUNT(*) AS reviews_count
    FROM reviews
    WHERE is_approved = true
    GROUP BY product_id
  ) rev ON rev.product_id = p.id`;

export const list = async ({
  type,
  category,
  search,
  color,
  material,
  fit,
  size,
  minPrice,
  maxPrice,
  featured,
  sort = 'newest',
  page = 1,
  limit = 12,
  includeInactive = false,
}) => {
  const where = [];
  const whereParams = [];

  if (!includeInactive) {
    where.push('p.is_active = true');
  }

  if (type === 'buy') where.push('p.is_purchasable = true');
  if (featured === true || featured === 'true') where.push('p.is_featured = true');

  if (category) {
    whereParams.push(category);
    where.push(`c.slug = $${whereParams.length}`);
  }

  if (color) {
    whereParams.push(`%${color}%`);
    where.push(`p.color ILIKE $${whereParams.length}`);
  }

  if (material) {
    whereParams.push(`%${material}%`);
    where.push(`p.material ILIKE $${whereParams.length}`);
  }

  if (fit) {
    whereParams.push(`%${fit}%`);
    where.push(`p.fit ILIKE $${whereParams.length}`);
  }

  if (size) {
    whereParams.push(size);
    where.push(`EXISTS (
      SELECT 1 FROM product_variants pv
      WHERE pv.product_id = p.id
        AND pv.size = $${whereParams.length}
        AND (pv.stock_quantity - COALESCE((
          SELECT SUM(ir.quantity)
          FROM inventory_reservations ir
          WHERE ir.variant_id = pv.id
            AND ir.status = 'active'
            AND ir.expires_at > NOW()
        ), 0)) > 0
    )`);
  }

  if (minPrice != null && minPrice !== '') {
    whereParams.push(Number(minPrice));
    where.push(`p.sale_price >= $${whereParams.length}`);
  }

  if (maxPrice != null && maxPrice !== '') {
    whereParams.push(Number(maxPrice));
    where.push(`p.sale_price <= $${whereParams.length}`);
  }

  if (search) {
    whereParams.push(`%${search.trim()}%`);
    const p1 = whereParams.length;
    whereParams.push(`%${search.trim()}%`);
    const p2 = whereParams.length;
    where.push(`(p.name ILIKE $${p1} OR p.description ILIKE $${p2} OR p.color ILIKE $${p1} OR p.material ILIKE $${p2})`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  let orderBy = 'p.created_at DESC, p.id DESC';
  if (sort === 'price_asc') orderBy = 'p.sale_price ASC NULLS LAST, p.id ASC';
  else if (sort === 'price_desc') orderBy = 'p.sale_price DESC NULLS LAST, p.id DESC';
  else if (sort === 'rating') orderBy = 'avg_rating DESC, p.created_at DESC, p.id DESC';

  const countSql = `SELECT COUNT(*) AS total FROM products p JOIN categories c ON c.id = p.category_id ${whereSql}`;
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Number(limit) || 12);
  const offset = (safePage - 1) * safeLimit;
  const queryParams = [...whereParams, safeLimit, offset];
  const itemsSql = `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
     ${whereSql} ORDER BY ${orderBy} LIMIT $${whereParams.length + 1} OFFSET $${whereParams.length + 2}`;

  const [{ rows: countRows }, { rows: items }] = await Promise.all([
    pool.query(countSql, whereParams),
    pool.query(itemsSql, queryParams),
  ]);
  const total = Number(countRows[0]?.total || 0);
  return { items, total };
};

export const findBySlug = async (slug) => {
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug,
       (SELECT COALESCE(AVG(r.rating), 5.0) FROM reviews r WHERE r.product_id = p.id AND r.is_approved = true) AS avg_rating,
       (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id AND r.is_approved = true) AS reviews_count
     FROM products p JOIN categories c ON c.id = p.category_id WHERE p.slug = $1 AND p.is_active = true LIMIT 1`,
    [slug]
  );
  const product = rows[0];
  if (!product) return null;

  const [{ rows: images }, { rows: variants }, { rows: reviews }] = await Promise.all([
    pool.query(
      'SELECT id, url, alt_text, is_primary, sort_order FROM product_images WHERE product_id = $1 ORDER BY is_primary DESC, sort_order',
      [product.id]
    ),
    pool.query(
      `SELECT pv.id, pv.sku, pv.size,
         pv.stock_quantity::INTEGER AS physical_stock,
         COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0)::INTEGER AS reserved_stock,
         GREATEST(0, pv.stock_quantity - COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0))::INTEGER AS available_stock,
         GREATEST(0, pv.stock_quantity - COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0)) AS stock_quantity
       FROM product_variants pv
       WHERE pv.product_id = $1
       ORDER BY pv.id`,
      [product.id]
    ),
    pool.query(
      `SELECT r.id, r.rating, r.title, r.comment, r.created_at, u.full_name AS user_name
       FROM reviews r JOIN users u ON u.id = r.user_id
       WHERE r.product_id = $1 AND r.is_approved = true
       ORDER BY r.created_at DESC LIMIT 10`,
      [product.id]
    ),
  ]);

  return { ...product, images, variants, reviews };
};

export const findById = async (id) => {
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = $1 LIMIT 1`,
    [id]
  );
  const product = rows[0];
  if (!product) return null;

  const [{ rows: images }, { rows: variants }] = await Promise.all([
    pool.query(
      'SELECT id, url, alt_text, is_primary, sort_order FROM product_images WHERE product_id = $1 ORDER BY is_primary DESC, sort_order',
      [product.id]
    ),
    pool.query(
      `SELECT pv.id, pv.sku, pv.size,
         pv.stock_quantity::INTEGER AS physical_stock,
         COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0)::INTEGER AS reserved_stock,
         GREATEST(0, pv.stock_quantity - COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0))::INTEGER AS available_stock,
         GREATEST(0, pv.stock_quantity - COALESCE((
           SELECT SUM(ir.quantity)
           FROM inventory_reservations ir
           WHERE ir.variant_id = pv.id
             AND ir.status = 'active'
             AND ir.expires_at > NOW()
         ), 0)) AS stock_quantity
       FROM product_variants pv
       WHERE pv.product_id = $1
       ORDER BY pv.id`,
      [product.id]
    ),
  ]);

  return { ...product, images, variants };
};

function mapProductDbError(err) {
  if (err?.code === '23505') {
    const detail = `${err.constraint || ''} ${err.detail || ''}`.toLowerCase();
    if (detail.includes('slug')) {
      return new AppError('A product with this slug already exists. Please choose a unique slug.', 409);
    }
    if (detail.includes('sku')) {
      return new AppError('A variant with this SKU already exists. Please use unique SKU codes.', 409);
    }
    return new AppError('A product or variant with these details already exists.', 409);
  }
  return err;
}

export const create = async (p) => {
  try {
    return await runInTransaction('Product.create', async (client) => {
      const { rows: catRows } = await client.query('SELECT id FROM categories WHERE id = $1 LIMIT 1', [p.categoryId]);
      if (!catRows.length) {
        throw new AppError('Selected category does not exist', 400);
      }

      const { rows } = await client.query(
        `INSERT INTO products (
          category_id, name, slug, description, color, material, fit, care_instructions,
          is_purchasable, is_featured, sale_price, original_price, is_active
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING id`,
        [
          p.categoryId,
          p.name.trim(),
          p.slug.trim().toLowerCase(),
          p.description ?? null,
          p.color ?? null,
          p.material ?? null,
          p.fit ?? 'Tailored Slim Fit',
          p.careInstructions ?? 'Dry clean only. Store on wooden hanger.',
          p.isPurchasable ?? true,
          p.isFeatured ?? false,
          p.salePrice ?? null,
          p.originalPrice ?? null,
          p.isActive ?? true,
        ]
      );
      const productId = rows[0].id;

      if (Array.isArray(p.images) && p.images.length) {
        for (let i = 0; i < p.images.length; i++) {
          const img = p.images[i];
          await client.query(
            `INSERT INTO product_images (product_id, url, alt_text, is_primary, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [productId, img.url, img.altText || p.name, Boolean(img.isPrimary ?? (i === 0)), i]
          );
        }
      }

      if (Array.isArray(p.variants) && p.variants.length) {
        const sortedVariants = [...p.variants].sort((a, b) =>
          String(a.size || '').trim().localeCompare(String(b.size || '').trim())
        );
        for (const v of sortedVariants) {
          await client.query(
            `INSERT INTO product_variants (product_id, sku, size, stock_quantity)
             VALUES ($1, $2, $3, $4)`,
            [productId, v.sku.trim(), v.size.trim(), Number(v.stockQuantity) || 0]
          );
        }
      }

      return productId;
    });
  } catch (err) {
    throw mapProductDbError(err);
  }
};

export const update = async (id, p) => {
  try {
    return await runInTransaction('Product.update', async (client) => {
      const { rows: catRows } = await client.query('SELECT id FROM categories WHERE id = $1 LIMIT 1', [p.categoryId]);
      if (!catRows.length) {
        throw new AppError('Selected category does not exist', 400);
      }

      // Lock existing variant rows in deterministic ascending id order BEFORE updating product or stock
      const { rows: existingVariants } = await client.query(
        'SELECT id, size, sku, stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY id ASC FOR UPDATE',
        [id]
      );
      const variantBySize = new Map(existingVariants.map((ev) => [ev.size, ev]));

      const { rows } = await client.query(
        `UPDATE products SET
          category_id = $1, name = $2, slug = $3, description = $4, color = $5, material = $6,
          fit = $7, care_instructions = $8, is_purchasable = $9, is_featured = $10,
          sale_price = $11, original_price = $12, is_active = $13, updated_at = CURRENT_TIMESTAMP
         WHERE id = $14
         RETURNING id`,
        [
          p.categoryId,
          p.name.trim(),
          p.slug.trim().toLowerCase(),
          p.description ?? null,
          p.color ?? null,
          p.material ?? null,
          p.fit ?? 'Tailored Slim Fit',
          p.careInstructions ?? 'Dry clean only. Store on wooden hanger.',
          p.isPurchasable ?? true,
          p.isFeatured ?? false,
          p.salePrice ?? null,
          p.originalPrice ?? null,
          p.isActive ?? true,
          id,
        ]
      );

      if (Array.isArray(p.images)) {
        await client.query('DELETE FROM product_images WHERE product_id = $1', [id]);
        for (let i = 0; i < p.images.length; i++) {
          const img = p.images[i];
          await client.query(
            `INSERT INTO product_images (product_id, url, alt_text, is_primary, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, img.url, img.altText || p.name, Boolean(img.isPrimary ?? (i === 0)), i]
          );
        }
      }

      if (Array.isArray(p.variants)) {
        const sortedVariants = [...p.variants].sort((a, b) =>
          String(a.size || '').trim().localeCompare(String(b.size || '').trim())
        );
        for (const v of sortedVariants) {
          const cleanSize = v.size.trim();
          const newStock = Math.max(0, Number(v.stockQuantity) || 0);
          const existingVar = variantBySize.get(cleanSize);
          if (existingVar) {
            const { rows: resRows } = await client.query(
              `SELECT COALESCE(SUM(quantity), 0)::INTEGER AS active_reserved
               FROM inventory_reservations
               WHERE variant_id = $1 AND status = 'active' AND expires_at > NOW()`,
              [existingVar.id]
            );
            const activeReserved = Number(resRows[0]?.active_reserved || 0);
            if (newStock < activeReserved) {
              throw new AppError(
                `Cannot reduce stock for size "${cleanSize}" to ${newStock} while ${activeReserved} unit(s) are actively reserved in checkout.`,
                409
              );
            }
          }

          await client.query(
            `INSERT INTO product_variants (product_id, sku, size, stock_quantity)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (product_id, size) DO UPDATE SET
               sku = EXCLUDED.sku,
               stock_quantity = EXCLUDED.stock_quantity`,
            [id, v.sku.trim(), cleanSize, newStock]
          );
        }
      }

      return rows[0] ? rows[0].id : null;
    });
  } catch (err) {
    throw mapProductDbError(err);
  }
};

export const updateStatus = async (id, isActive) => {
  const { rows } = await pool.query(
    `UPDATE products
     SET is_active = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2
     RETURNING id`,
    [Boolean(isActive), id]
  );
  return rows[0] ? rows[0].id : null;
};

/**
 * Permanently deletes a product while preserving all historical order items,
 * invoices, and payment records via immutable order-item snapshots and NULL links.
 * Locks all associated variants in deterministic ascending id order first, then
 * rejects deletion with HTTP 409 if any active or unresolved order reservations exist.
 */
export const remove = async (id, { actorId = null, reqIp = null } = {}) =>
  runInTransaction('Product.remove', async (client) => {
    // 1. Lock associated product_variants FIRST in ascending id order to serialize against checkout/confirm
    await client.query(
      'SELECT id, sku, size, stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY id ASC FOR UPDATE',
      [id]
    );

    // 2. Lock product row
    const { rows: existing } = await client.query(
      'SELECT id, name, slug, category_id, color, material FROM products WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!existing.length) {
      return null;
    }
    const product = existing[0];

    // 3. Block deletion if active or unresolved order reservations reference this product or any variant
    const { rows: blockingReservations } = await client.query(
      `SELECT ir.id, ir.order_id, ir.variant_id, ir.quantity, ir.status, ir.expires_at,
              o.order_number, o.status AS order_status
       FROM inventory_reservations ir
       LEFT JOIN orders o ON o.id = ir.order_id
       WHERE (
         ir.product_id = $1
         OR EXISTS (
           SELECT 1 FROM product_variants pv2
           WHERE pv2.id = ir.variant_id AND pv2.product_id = $1
         )
       )
         AND ir.status = 'active'
         AND (
           ir.expires_at > NOW()
           OR o.id IS NULL
           OR o.status NOT IN ('cancelled', 'delivered', 'refunded')
         )
       ORDER BY ir.variant_id ASC, ir.id ASC
       FOR UPDATE OF ir`,
      [product.id]
    );

    if (blockingReservations.length > 0) {
      const heldUnits = blockingReservations.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
      const pendingOrderNums = Array.from(
        new Set(blockingReservations.map((r) => r.order_number || `#${r.order_id}`).filter(Boolean))
      );
      throw new AppError(
        `Cannot delete product "${product.name}" while ${heldUnits} unit(s) are held in active reservations for unresolved orders (${pendingOrderNums.join(', ')}). Resolve or cancel pending orders first.`,
        409
      );
    }

    // 4. Preserve immutable historical snapshot fields on any referencing order_items before deletion
    await client.query(
      `UPDATE order_items oi
       SET
         product_name = COALESCE(oi.product_name, src.product_name),
         product_slug = COALESCE(oi.product_slug, src.product_slug),
         sku = COALESCE(oi.sku, src.sku),
         size = COALESCE(oi.size, src.size),
         color = COALESCE(oi.color, src.color),
         material = COALESCE(oi.material, src.material),
         image_url = COALESCE(oi.image_url, oi.product_image_url, src.image_url),
         product_image_url = COALESCE(oi.product_image_url, oi.image_url, src.image_url),
         line_total = COALESCE(oi.line_total, ROUND(oi.quantity * oi.unit_price, 2)),
         product_id = NULL,
         variant_id = NULL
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
         JOIN products p ON p.id = $1
         WHERE oi2.product_id = p.id OR pv.product_id = p.id
       ) AS src
       WHERE oi.id = src.order_item_id`,
      [product.id]
    );

    const { rows: deletedRows } = await client.query(
      'DELETE FROM products WHERE id = $1 RETURNING id, name, slug, category_id',
      [product.id]
    );
    if (!deletedRows.length) {
      return null;
    }

    await client.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
      [
        actorId,
        'PRODUCT_DELETED',
        'products',
        String(product.id),
        JSON.stringify({
          productId: product.id,
          name: product.name,
          slug: product.slug,
          categoryId: product.category_id,
        }),
        reqIp,
      ]
    );

    return {
      removed: true,
      deleted: true,
      archived: false,
      id: deletedRows[0].id,
      name: deletedRows[0].name,
      slug: deletedRows[0].slug,
      categoryId: deletedRows[0].category_id,
    };
  });

export const getRelated = async (productId, categoryId, limit = 4) => {
  const { rows } = await pool.query(
    `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
     WHERE p.id != $1 AND p.category_id = $2 AND p.is_active = true
     ORDER BY p.is_featured DESC, p.created_at DESC LIMIT $3`,
    [productId, categoryId, limit]
  );
  return rows;
};
