import { pool } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { runInTransaction } from '../utils/transaction.js';

const RESERVATION_STATUSES = ['active', 'completed', 'released', 'expired'];
const ALLOWED_RELEASE_STATUSES = ['released', 'expired'];

function parsePositiveInt(val, label) {
  const num = Number(val);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) {
    throw new AppError(`Invalid ${label}. Must be a positive integer.`, 400);
  }
  return num;
}

/**
 * Consolidates items by variantId and sorts ascending so multi-variant FOR UPDATE
 * row locks are always acquired in deterministic order (preventing deadlocks).
 */
function normalizeAndSortItems(items) {
  if (!Array.isArray(items) || !items.length) {
    throw new AppError('Cannot reserve empty inventory items', 400);
  }
  const byVariant = new Map();
  for (const item of items) {
    const variantId = parsePositiveInt(item?.variantId, 'variantId');
    const quantity = parsePositiveInt(item?.quantity, 'quantity');
    const existing = byVariant.get(variantId);
    if (existing) {
      existing.quantity += quantity;
    } else {
      byVariant.set(variantId, {
        variantId,
        quantity,
        productName: item?.productName || 'product',
      });
    }
  }
  return Array.from(byVariant.values()).sort((a, b) => a.variantId - b.variantId);
}

/**
 * Initializes the inventory_reservations schema and indexes if they do not exist.
 */
export const initReservationSchema = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory_reservations (
      id SERIAL PRIMARY KEY,
      reservation_code VARCHAR(60) NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id INTEGER NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      variant_id INTEGER NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      status VARCHAR(30) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'released', 'expired')),
      payment_id INTEGER NULL REFERENCES payments(id) ON DELETE SET NULL,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_inv_res_variant_active ON inventory_reservations (variant_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_inv_res_order ON inventory_reservations (order_id);
    CREATE INDEX IF NOT EXISTS idx_inv_res_user ON inventory_reservations (user_id);
  `);
};

/**
 * Calculates physical, active reserved, and available purchase stock for a variant.
 * Expired, released, and completed reservations are excluded from active_reserved.
 */
export const getVariantStockSummary = async (variantId, clientOrPool = pool) => {
  const cleanVariantId = parsePositiveInt(variantId, 'variantId');
  const { rows } = await clientOrPool.query(
    `SELECT GREATEST(0, pv.stock_quantity - COALESCE((
      SELECT SUM(ir.quantity)
      FROM inventory_reservations ir
      WHERE ir.variant_id = pv.id
        AND ir.status = 'active'
        AND ir.expires_at > NOW()
    ), 0))::INTEGER AS available_stock,
    pv.stock_quantity::INTEGER AS physical_stock,
    COALESCE((
      SELECT SUM(ir.quantity)
      FROM inventory_reservations ir
      WHERE ir.variant_id = pv.id
        AND ir.status = 'active'
        AND ir.expires_at > NOW()
    ), 0)::INTEGER AS reserved_stock
    FROM product_variants pv
    WHERE pv.id = $1 LIMIT 1`,
    [cleanVariantId]
  );
  if (!rows.length) {
    return { physical_stock: 0, reserved_stock: 0, available_stock: 0, exists: false };
  }
  return {
    physical_stock: Number(rows[0].physical_stock || 0),
    reserved_stock: Number(rows[0].reserved_stock || 0),
    available_stock: Number(rows[0].available_stock || 0),
    exists: true,
  };
};

/**
 * Calculates current available purchase stock for a variant (physical stock minus active reservations).
 */
export const getAvailableStock = async (variantId, clientOrPool = pool) => {
  const summary = await getVariantStockSummary(variantId, clientOrPool);
  return summary.available_stock;
};

/**
 * Reserves inventory for an order within an ongoing database transaction.
 * Locks variant rows in deterministic ascending variantId order (FOR UPDATE) to prevent
 * overselling and deadlocks under concurrent requests.
 */
export const reserveInventory = async ({ userId, orderId, items, expiryMinutes = 15 }, client) => {
  if (!client || typeof client.query !== 'function') {
    throw new AppError('Active transaction client is required to reserve inventory', 500);
  }
  const cleanUserId = parsePositiveInt(userId, 'userId');
  const cleanOrderId = parsePositiveInt(orderId, 'orderId');
  const cleanExpiryMinutes = parsePositiveInt(expiryMinutes, 'expiryMinutes');
  const sortedItems = normalizeAndSortItems(items);

  const reservations = [];

  for (const item of sortedItems) {
    // 1. Lock the variant row in ascending variantId order
    const { rows: vRows } = await client.query(
      `SELECT pv.*, p.name AS product_name, p.is_purchasable, p.is_active
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE pv.id = $1 FOR UPDATE`,
      [item.variantId]
    );

    const variant = vRows[0];
    if (!variant || !variant.is_active || !variant.is_purchasable) {
      throw new AppError(`Item "${item.productName || 'product'}" is not available for purchase`, 400);
    }

    // 2. Calculate currently active (unexpired) reservations for this variant
    const { rows: rRows } = await client.query(
      `SELECT COALESCE(SUM(quantity), 0) AS reserved_quantity
       FROM inventory_reservations
       WHERE variant_id = $1
         AND status = 'active'
         AND expires_at > NOW()`,
      [item.variantId]
    );

    const activeReserved = Number(rRows[0]?.reserved_quantity || 0);
    const availableStock = Number(variant.stock_quantity) - activeReserved;

    if (availableStock < item.quantity) {
      throw new AppError(
        `Insufficient available stock for "${variant.product_name}" (Size: ${variant.size}). Available: ${Math.max(0, availableStock)}, Requested: ${item.quantity}`,
        400
      );
    }

    // 3. Insert reservation record with expiry window
    const randomSuffix = Math.floor(10000 + Math.random() * 90000);
    const reservationCode = `RES-${Date.now().toString().slice(-6)}-${item.variantId}-${randomSuffix}`;

    const { rows: resRows } = await client.query(
      `INSERT INTO inventory_reservations (
        reservation_code, user_id, order_id, product_id, variant_id,
        quantity, status, expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 'active', NOW() + ($7 || ' minutes')::INTERVAL)
      RETURNING *`,
      [
        reservationCode,
        cleanUserId,
        cleanOrderId,
        variant.product_id,
        variant.id,
        item.quantity,
        cleanExpiryMinutes,
      ]
    );

    reservations.push(resRows[0]);
  }

  return reservations;
};

/**
 * Converts active reservations for an order into guarded physical stock decrements.
 * - Fails explicitly if an order has zero reservation rows (prevents unreserved confirmations).
 * - Acquires variant FOR UPDATE locks in ascending variant_id order BEFORE locking reservations
 *   to keep lock acquisition consistent across checkout, confirmation, and product deletion.
 * - Eliminates GREATEST(0, ...) masking and verifies stock_quantity >= quantity cleanly.
 * - Strictly idempotent when reservations are already completed.
 */
export const confirmReservationsForOrder = async (orderId, paymentId = null, clientOrPool = pool) => {
  const cleanOrderId = parsePositiveInt(orderId, 'orderId');
  const externalClient = clientOrPool && clientOrPool !== pool && typeof clientOrPool.query === 'function'
    ? clientOrPool
    : null;

  return runInTransaction('Reservation.confirmReservationsForOrder', async (client) => {
    // 1. Inspect existing reservation rows for this order deterministically
    const { rows: allReservations } = await client.query(
      `SELECT * FROM inventory_reservations
       WHERE order_id = $1
       ORDER BY variant_id ASC, id ASC`,
      [cleanOrderId]
    );

    if (!allReservations.length) {
      throw new AppError(
        'No inventory reservations found for this order. Inventory cannot be confirmed without reserved stock.',
        400
      );
    }

    for (const r of allReservations) {
      if (Number(r.order_id) !== cleanOrderId) {
        throw new AppError('Reservation order ownership mismatch detected during confirmation.', 409);
      }
      if (!RESERVATION_STATUSES.includes(r.status)) {
        throw new AppError(`Invalid reservation state "${r.status}" encountered.`, 409);
      }
      const qty = Number(r.quantity);
      if (!Number.isSafeInteger(qty) || qty <= 0) {
        throw new AppError('Invalid reservation quantity encountered during confirmation.', 400);
      }
    }

    const activeRows = allReservations.filter((r) => r.status === 'active');
    const completedRows = allReservations.filter((r) => r.status === 'completed');
    const expiredRows = allReservations.filter((r) => r.status === 'expired');
    const releasedRows = allReservations.filter((r) => r.status === 'released');

    // If nothing is currently active, check terminal states cleanly
    if (!activeRows.length) {
      if (releasedRows.length) {
        throw new AppError('The inventory reservation for this order was cancelled or released.', 400);
      }
      if (expiredRows.length) {
        throw new AppError('The inventory reservation for this order has expired. Payment cannot be completed with a stale session.', 400);
      }
      if (completedRows.length) {
        return { success: true, count: completedRows.length, alreadyCompleted: true };
      }
      throw new AppError('No active inventory reservations found for this order.', 400);
    }

    if (releasedRows.length || expiredRows.length) {
      throw new AppError('Order reservations are in an inconsistent released or expired state and cannot be confirmed.', 400);
    }

    // 2. Lock affected product_variants FIRST in deterministic ascending variant_id order
    const sortedVariantIds = Array.from(
      new Set(activeRows.map((r) => parsePositiveInt(r.variant_id, 'variant_id')))
    ).sort((a, b) => a - b);

    const lockedVariantMap = new Map();
    for (const variantId of sortedVariantIds) {
      const { rows: vRows } = await client.query(
        `SELECT id, product_id, sku, size, stock_quantity
         FROM product_variants
         WHERE id = $1 FOR UPDATE`,
        [variantId]
      );
      if (!vRows.length) {
        throw new AppError(
          `Product variant #${variantId} no longer exists. Inventory cannot be confirmed.`,
          409
        );
      }
      lockedVariantMap.set(variantId, vRows[0]);
    }

    // 3. Re-read and lock reservation rows for this order now that variant locks are held
    const { rows: lockedAll } = await client.query(
      `SELECT * FROM inventory_reservations
       WHERE order_id = $1
       ORDER BY variant_id ASC, id ASC
       FOR UPDATE`,
      [cleanOrderId]
    );

    const lockedActive = lockedAll.filter((r) => r.status === 'active');
    const lockedCompleted = lockedAll.filter((r) => r.status === 'completed');
    const lockedReleased = lockedAll.filter((r) => r.status === 'released');
    const lockedExpired = lockedAll.filter((r) => r.status === 'expired');

    if (!lockedActive.length) {
      if (lockedReleased.length) {
        throw new AppError('The inventory reservation for this order was cancelled or released.', 400);
      }
      if (lockedExpired.length) {
        throw new AppError('The inventory reservation for this order has expired. Payment cannot be completed with a stale session.', 400);
      }
      if (lockedCompleted.length) {
        return { success: true, count: lockedCompleted.length, alreadyCompleted: true };
      }
      throw new AppError('No active inventory reservations found for this order.', 400);
    }

    if (lockedReleased.length || lockedExpired.length) {
      throw new AppError('Order reservations are in an inconsistent released or expired state and cannot be confirmed.', 400);
    }

    // Ensure every locked active row corresponds to our locked variant set & validate quantities
    const requiredByVariant = new Map();
    const hasExpiredTimestampByVariant = new Map();
    const now = new Date();

    for (const resRow of lockedActive) {
      if (Number(resRow.order_id) !== cleanOrderId) {
        throw new AppError('Reservation order ownership mismatch detected during confirmation.', 409);
      }
      const vid = parsePositiveInt(resRow.variant_id, 'variant_id');
      if (!lockedVariantMap.has(vid)) {
        const { rows: lateVRows } = await client.query(
          `SELECT id, product_id, sku, size, stock_quantity FROM product_variants WHERE id = $1 FOR UPDATE`,
          [vid]
        );
        if (!lateVRows.length) {
          throw new AppError(`Product variant #${vid} no longer exists. Inventory cannot be confirmed.`, 409);
        }
        lockedVariantMap.set(vid, lateVRows[0]);
      }
      const qty = parsePositiveInt(resRow.quantity, 'reservation quantity');
      requiredByVariant.set(vid, (requiredByVariant.get(vid) || 0) + qty);

      if (new Date(resRow.expires_at) <= now) {
        hasExpiredTimestampByVariant.set(vid, true);
      }
    }

    // 4. Validate physical stock and expired-session policy across ALL variants before mutating anything
    const deductionIds = Array.from(requiredByVariant.keys()).sort((a, b) => a - b);
    for (const vid of deductionIds) {
      const variant = lockedVariantMap.get(vid);
      const neededQty = requiredByVariant.get(vid);
      const currentPhysicalStock = Number(variant.stock_quantity);

      if (!Number.isFinite(currentPhysicalStock) || currentPhysicalStock < neededQty) {
        throw new AppError(
          `Insufficient physical stock for variant #${vid}. Available: ${Math.max(0, currentPhysicalStock || 0)}, Required: ${neededQty}.`,
          409
        );
      }

      if (hasExpiredTimestampByVariant.get(vid)) {
        const { rows: otherRes } = await client.query(
          `SELECT COALESCE(SUM(quantity), 0) AS other_reserved
           FROM inventory_reservations
           WHERE variant_id = $1
             AND status = 'active'
             AND expires_at > NOW()
             AND order_id != $2`,
          [vid, cleanOrderId]
        );
        const otherReserved = Number(otherRes[0]?.other_reserved || 0);
        const availableAfterOtherHolds = currentPhysicalStock - otherReserved;

        if (availableAfterOtherHolds < neededQty) {
          throw new AppError(
            'Inventory reservation expired and item is no longer available in stock. Payment cannot be confirmed.',
            400
          );
        }
      }
    }

    // 5. Perform guarded physical stock decrement (no GREATEST(0, ...) masking)
    for (const vid of deductionIds) {
      const neededQty = requiredByVariant.get(vid);
      const { rows: updatedVariantRows, rowCount } = await client.query(
        `UPDATE product_variants
         SET stock_quantity = stock_quantity - $1
         WHERE id = $2 AND stock_quantity >= $1
         RETURNING id, stock_quantity`,
        [neededQty, vid]
      );
      if (!rowCount || !updatedVariantRows.length) {
        throw new AppError(
          `Insufficient physical stock while confirming deduction for variant #${vid}.`,
          409
        );
      }
    }

    // 6. Atomically transition active reservations to completed
    for (const resRow of lockedActive) {
      const { rowCount } = await client.query(
        `UPDATE inventory_reservations
         SET status = 'completed',
             payment_id = COALESCE($1, payment_id),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND order_id = $3 AND status = 'active'
         RETURNING id`,
        [paymentId, resRow.id, cleanOrderId]
      );
      if (!rowCount) {
        throw new AppError('Reservation state changed concurrently during confirmation.', 409);
      }
    }

    return { success: true, count: lockedActive.length, alreadyCompleted: false };
  }, externalClient);
};

/**
 * Releases active reservations for an order (e.g. upon payment failure, definitive cancellation, or expiry).
 * Strictly idempotent: never modifies completed/released rows or physical stock.
 */
export const releaseReservationsForOrder = async (orderId, targetStatus = 'released', clientOrPool = pool) => {
  const cleanOrderId = parsePositiveInt(orderId, 'orderId');
  if (!ALLOWED_RELEASE_STATUSES.includes(targetStatus)) {
    throw new AppError(`Invalid target release status "${targetStatus}".`, 400);
  }
  const { rows } = await clientOrPool.query(
    `UPDATE inventory_reservations
     SET status = $1,
         updated_at = CURRENT_TIMESTAMP
     WHERE order_id = $2 AND status = 'active'
     RETURNING id, variant_id, quantity`,
    [targetStatus, cleanOrderId]
  );
  return rows;
};

/**
 * Background / on-demand cleaner: Marks all expired active reservations as 'expired'.
 * Safe for concurrent executions across multiple worker instances.
 */
export const cleanupExpiredReservations = async (clientOrPool = pool) => {
  const { rows } = await clientOrPool.query(
    `UPDATE inventory_reservations
     SET status = 'expired',
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'active' AND expires_at <= NOW()
     RETURNING id, order_id, variant_id, quantity`
  );
  return rows;
};

/**
 * Validates whether an order still holds an active, unexpired reservation.
 */
export const checkOrderReservationStatus = async (orderId, clientOrPool = pool) => {
  const { rows } = await clientOrPool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'active' AND expires_at > NOW()) AS active_valid_count,
       COUNT(*) FILTER (WHERE status = 'expired' OR (status = 'active' AND expires_at <= NOW())) AS expired_count,
       COUNT(*) FILTER (WHERE status = 'completed') AS completed_count,
       COUNT(*) FILTER (WHERE status = 'released') AS released_count,
       MIN(expires_at) AS earliest_expiry
     FROM inventory_reservations
     WHERE order_id = $1`,
    [orderId]
  );

  const stats = rows[0] || {};
  const activeValid = Number(stats.active_valid_count || 0);
  const expired = Number(stats.expired_count || 0);
  const completed = Number(stats.completed_count || 0);
  const released = Number(stats.released_count || 0);

  return {
    isValid: activeValid > 0,
    isCompleted: completed > 0,
    isExpired: expired > 0 && activeValid === 0 && completed === 0,
    isReleased: released > 0 && activeValid === 0 && completed === 0,
    earliestExpiry: stats.earliest_expiry,
  };
};
