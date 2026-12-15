import { pool } from '../config/db.js';
import { AppError } from '../utils/AppError.js';

export const list = async ({ includeInactive = false } = {}) => {
  const where = includeInactive ? '' : 'WHERE is_active = true';
  const { rows } = await pool.query(
    `SELECT c.*,
       (SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id AND p.is_active = true) AS products_count,
       (SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id) AS total_products_count
     FROM categories c ${where} ORDER BY sort_order, name`
  );
  return rows;
};

export const findById = async (id) => {
  const { rows } = await pool.query('SELECT * FROM categories WHERE id = $1 LIMIT 1', [id]);
  return rows[0] || null;
};

export const findBySlug = async (slug) => {
  const { rows } = await pool.query('SELECT * FROM categories WHERE slug = $1 LIMIT 1', [slug]);
  return rows[0] || null;
};

export const create = async ({ name, slug, description = null, parentId = null, sortOrder = 0, isActive = true }) => {
  const { rows } = await pool.query(
    `INSERT INTO categories (name, slug, description, parent_id, sort_order, is_active)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [name.trim(), slug.trim().toLowerCase(), description ? description.trim() : null, parentId || null, Number(sortOrder) || 0, Boolean(isActive)]
  );
  return rows[0];
};

export const update = async (id, { name, slug, description = null, parentId = null, sortOrder = 0, isActive = true }) => {
  const { rows } = await pool.query(
    `UPDATE categories SET name = $1, slug = $2, description = $3, parent_id = $4, sort_order = $5, is_active = $6
     WHERE id = $7
     RETURNING *`,
    [name.trim(), slug.trim().toLowerCase(), description ? description.trim() : null, parentId || null, Number(sortOrder) || 0, Boolean(isActive), id]
  );
  return rows[0] || null;
};

export const updateStatus = async (id, isActive) => {
  const { rows } = await pool.query(
    `UPDATE categories SET is_active = $1 WHERE id = $2 RETURNING *`,
    [Boolean(isActive), id]
  );
  return rows[0] || null;
};

export const remove = async (id, { reassignToCategoryId = null } = {}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: catRows } = await client.query(
      'SELECT * FROM categories WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!catRows.length) {
      await client.query('ROLLBACK');
      return null;
    }
    const category = catRows[0];

    const { rows: countRows } = await client.query(
      'SELECT COUNT(*)::int AS total FROM products WHERE category_id = $1',
      [id]
    );
    const productCount = Number(countRows[0]?.total || 0);
    let reassignedCount = 0;

    if (productCount > 0) {
      const targetId = reassignToCategoryId ? Number(reassignToCategoryId) : null;
      if (!targetId) {
        throw new AppError(
          `Cannot delete category "${category.name}" because it contains ${productCount} product(s). Reassign them to another category first.`,
          409
        );
      }
      if (targetId === Number(id)) {
        throw new AppError('Cannot reassign products to the same category being deleted.', 400);
      }
      const { rows: targetRows } = await client.query(
        'SELECT id FROM categories WHERE id = $1 LIMIT 1',
        [targetId]
      );
      if (!targetRows.length) {
        throw new AppError('Selected target category for reassignment does not exist.', 400);
      }
      const updateRes = await client.query(
        'UPDATE products SET category_id = $1, updated_at = CURRENT_TIMESTAMP WHERE category_id = $2',
        [targetId, id]
      );
      reassignedCount = updateRes.rowCount || 0;
    }

    const { rowCount } = await client.query('DELETE FROM categories WHERE id = $1', [id]);
    await client.query('COMMIT');
    return rowCount > 0 ? { removed: true, reassignedCount } : null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};
