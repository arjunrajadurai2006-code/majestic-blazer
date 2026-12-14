import { pool } from '../config/db.js';
import { AppError } from '../utils/AppError.js';

export const calculateCouponDiscountPaise = (coupon, subtotalPaise) => {
  const minOrderPaise = Math.round(Number(coupon.min_order_value || 0) * 100);
  if (subtotalPaise < minOrderPaise) {
    throw new AppError(`Minimum order value of ₹${coupon.min_order_value} required for this coupon`, 400);
  }

  let discountPaise = 0;
  if (coupon.discount_type === 'percentage') {
    const pct = Number(coupon.discount_value || 0);
    discountPaise = Math.round((subtotalPaise * pct) / 100);
    if (coupon.max_discount !== null && coupon.max_discount !== undefined) {
      const maxDiscountPaise = Math.round(Number(coupon.max_discount) * 100);
      if (discountPaise > maxDiscountPaise) {
        discountPaise = maxDiscountPaise;
      }
    }
  } else {
    discountPaise = Math.round(Number(coupon.discount_value || 0) * 100);
  }

  discountPaise = Math.max(0, Math.min(discountPaise, subtotalPaise));
  return {
    discountPaise,
    discountAmount: discountPaise / 100,
  };
};

const assertCouponTimeAndUsage = (coupon) => {
  const now = new Date();
  if (coupon.valid_from && new Date(coupon.valid_from) > now) {
    throw new AppError('This coupon is not yet active', 400);
  }
  if (coupon.valid_to && new Date(coupon.valid_to) < now) {
    throw new AppError('This coupon has expired', 400);
  }
  if (coupon.usage_limit !== null && coupon.usage_limit !== undefined && Number(coupon.times_used) >= Number(coupon.usage_limit)) {
    throw new AppError('This coupon usage limit has been reached', 400);
  }
};

export const validate = async (code, cartTotal) => {
  if (!code || typeof code !== 'string' || !code.trim()) {
    throw new AppError('Coupon code is required', 400);
  }
  const numericCartTotal = Number(cartTotal);
  if (!Number.isFinite(numericCartTotal) || numericCartTotal < 0) {
    throw new AppError('Cart total must be a valid non-negative amount', 400);
  }

  const { rows } = await pool.query(
    'SELECT * FROM coupons WHERE UPPER(code) = $1 AND is_active = true LIMIT 1',
    [code.trim().toUpperCase()]
  );
  const coupon = rows[0];
  if (!coupon) throw new AppError('Invalid coupon code', 404);

  assertCouponTimeAndUsage(coupon);
  const subtotalPaise = Math.round(numericCartTotal * 100);
  const { discountAmount } = calculateCouponDiscountPaise(coupon, subtotalPaise);

  return {
    code: coupon.code,
    discountType: coupon.discount_type,
    discountValue: Number(coupon.discount_value),
    maxDiscount: coupon.max_discount !== null && coupon.max_discount !== undefined ? Number(coupon.max_discount) : null,
    discountAmount,
  };
};

/**
 * Locks coupon row inside an active order transaction, verifies eligibility, calculates discount,
 * and increments usage atomically so concurrent checkouts cannot exceed usage_limit.
 */
export const redeemForOrderTransaction = async (client, code, subtotalPaise) => {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new AppError('Invalid coupon code', 400);
  }

  const { rows } = await client.query(
    'SELECT * FROM coupons WHERE UPPER(code) = $1 FOR UPDATE',
    [cleanCode]
  );
  const coupon = rows[0];
  if (!coupon) {
    throw new AppError('Invalid coupon code', 400);
  }
  if (!coupon.is_active) {
    throw new AppError('This coupon is no longer active', 400);
  }

  assertCouponTimeAndUsage(coupon);
  const { discountPaise, discountAmount } = calculateCouponDiscountPaise(coupon, subtotalPaise);

  const { rows: updatedRows, rowCount } = await client.query(
    `UPDATE coupons
     SET times_used = times_used + 1
     WHERE id = $1
       AND is_active = true
       AND (usage_limit IS NULL OR times_used < usage_limit)
     RETURNING *`,
    [coupon.id]
  );
  if (!rowCount || !updatedRows.length) {
    throw new AppError('This coupon usage limit has been reached', 400);
  }

  return {
    coupon: updatedRows[0],
    code: coupon.code,
    discountPaise,
    discountAmount,
  };
};

export const listAll = async () => {
  const { rows } = await pool.query('SELECT * FROM coupons ORDER BY created_at DESC');
  return rows;
};

export const create = async (c) => {
  const { rows } = await pool.query(
    `INSERT INTO coupons (code, discount_type, discount_value, min_order_value, max_discount, valid_from, valid_to, usage_limit, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      c.code.trim().toUpperCase(),
      c.discountType,
      Number(c.discountValue),
      Number(c.minOrderValue) || 0,
      c.maxDiscount ? Number(c.maxDiscount) : null,
      c.validFrom || null,
      c.validTo || null,
      c.usageLimit ? Number(c.usageLimit) : null,
      c.isActive ?? true,
    ]
  );
  return rows[0];
};

export const remove = async (id) => {
  const { rowCount } = await pool.query('DELETE FROM coupons WHERE id = $1', [id]);
  return rowCount > 0;
};

