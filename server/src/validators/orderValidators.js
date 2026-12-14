import { AppError } from '../utils/AppError.js';

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
];

export const ORDER_DELIVERY_TYPES = ['delivery', 'pickup'];
export const MAX_PG_INT = 2147483647;
// Accommodates individual and group/wedding bespoke orders while blocking abusive payloads
export const MAX_ORDER_ITEM_QUANTITY = 100;
export const MAX_ORDER_LINE_ENTRIES = 100;
export const MAX_DISTINCT_ORDER_VARIANTS = 50;

const parseStrictPositiveInt = (value, fieldName) => {
  if (typeof value === 'boolean' || value === null || value === undefined) {
    throw new AppError(`${fieldName} must be a positive integer.`, 400);
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_PG_INT) {
      throw new AppError(`${fieldName} must be a positive integer.`, 400);
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      throw new AppError(`${fieldName} must be a positive integer.`, 400);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PG_INT) {
      throw new AppError(`${fieldName} exceeds allowable integer range.`, 400);
    }
    return parsed;
  }
  throw new AppError(`${fieldName} must be a positive integer.`, 400);
};

const normalizeShippingAddress = (shippingAddress) => {
  if (shippingAddress === undefined || shippingAddress === null || shippingAddress === '') {
    return null;
  }
  if (typeof shippingAddress === 'string') {
    const trimmed = shippingAddress.trim();
    if (!trimmed) return null;
    if (trimmed.length > 1000) {
      throw new AppError('shippingAddress cannot exceed 1000 characters.', 400);
    }
    return trimmed;
  }
  if (typeof shippingAddress === 'object' && !Array.isArray(shippingAddress)) {
    const serialized = JSON.stringify(shippingAddress);
    if (!serialized || serialized === '{}' || serialized.length > 2000) {
      throw new AppError('shippingAddress must be a valid non-empty address object under 2000 characters.', 400);
    }
    return serialized;
  }
  throw new AppError('shippingAddress must be a valid string or address object.', 400);
};

/**
 * Normalizes and strictly validates checkout payload (items, quantities, address, deliveryType, couponCode).
 * Consolidates duplicate variantId entries prior to inventory checks and discards client financial fields.
 */
export const normalizeAndValidateOrderInput = (payload) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError('Request body must be a valid JSON object.', 400);
  }

  const {
    items,
    addressId = null,
    deliveryType = 'delivery',
    shippingAddress = null,
    couponCode = null,
    notes = null,
  } = payload;

  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('Order must contain at least one item.', 400);
  }
  if (items.length > MAX_ORDER_LINE_ENTRIES) {
    throw new AppError(`Order cannot contain more than ${MAX_ORDER_LINE_ENTRIES} line entries.`, 400);
  }

  const consolidatedMap = new Map();
  for (let idx = 0; idx < items.length; idx += 1) {
    const rawItem = items[idx];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new AppError(`Order item at index ${idx} must be a valid object.`, 400);
    }

    const variantId = parseStrictPositiveInt(rawItem.variantId, 'variantId');
    const qty = parseStrictPositiveInt(rawItem.quantity, 'quantity');
    if (qty > MAX_ORDER_ITEM_QUANTITY) {
      throw new AppError(`Quantity per item cannot exceed ${MAX_ORDER_ITEM_QUANTITY}.`, 400);
    }

    const combinedQty = (consolidatedMap.get(variantId) || 0) + qty;
    if (combinedQty > MAX_ORDER_ITEM_QUANTITY) {
      throw new AppError(
        `Combined quantity for variant ${variantId} cannot exceed ${MAX_ORDER_ITEM_QUANTITY}.`,
        400
      );
    }
    consolidatedMap.set(variantId, combinedQty);
  }

  if (consolidatedMap.size > MAX_DISTINCT_ORDER_VARIANTS) {
    throw new AppError(`Order cannot contain more than ${MAX_DISTINCT_ORDER_VARIANTS} distinct variants.`, 400);
  }

  // Deterministic variantId ascending order prevents multi-item FOR UPDATE deadlocks
  const normalizedItems = Array.from(consolidatedMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([variantId, quantity]) => ({ variantId, quantity }));

  if (deliveryType === undefined || deliveryType === null || typeof deliveryType !== 'string') {
    throw new AppError('deliveryType must be either "delivery" or "pickup".', 400);
  }
  const cleanDeliveryType = deliveryType.trim().toLowerCase();
  if (!ORDER_DELIVERY_TYPES.includes(cleanDeliveryType)) {
    throw new AppError(`Invalid deliveryType. Allowed values: ${ORDER_DELIVERY_TYPES.join(', ')}`, 400);
  }

  let normalizedAddressId = null;
  if (addressId !== undefined && addressId !== null && addressId !== '') {
    normalizedAddressId = parseStrictPositiveInt(addressId, 'addressId');
  }

  const normalizedShippingAddress = normalizeShippingAddress(shippingAddress);

  if (cleanDeliveryType === 'delivery' && normalizedAddressId === null && !normalizedShippingAddress) {
    throw new AppError('A valid delivery address is required for courier delivery.', 400);
  }

  let normalizedCouponCode = null;
  if (couponCode !== undefined && couponCode !== null && couponCode !== '') {
    if (typeof couponCode !== 'string') {
      throw new AppError('couponCode must be a string.', 400);
    }
    const cleanCode = couponCode.trim().toUpperCase();
    if (cleanCode.length > 50) {
      throw new AppError('couponCode cannot exceed 50 characters.', 400);
    }
    if (cleanCode) {
      normalizedCouponCode = cleanCode;
    }
  }

  let normalizedNotes = null;
  if (notes !== undefined && notes !== null && notes !== '') {
    if (typeof notes !== 'string') {
      throw new AppError('notes must be a string.', 400);
    }
    const trimmedNotes = notes.trim();
    if (trimmedNotes.length > 1000) {
      throw new AppError('notes cannot exceed 1000 characters.', 400);
    }
    normalizedNotes = trimmedNotes || null;
  }

  return {
    items: normalizedItems,
    addressId: normalizedAddressId,
    deliveryType: cleanDeliveryType,
    shippingAddress: normalizedShippingAddress,
    couponCode: normalizedCouponCode,
    notes: normalizedNotes,
  };
};

/**
 * Validates and sanitizes checkout payload before reaching controller/model.
 */
export const validateCreateOrderPayload = (req, res, next) => {
  try {
    req.body = normalizeAndValidateOrderInput(req.body);
    return next();
  } catch (err) {
    return next(err);
  }
};

export const PERMITTED_STATUS_TRANSITIONS = {
  pending: ['pending', 'confirmed', 'cancelled'],
  confirmed: ['confirmed', 'shipped', 'delivered', 'cancelled'],
  shipped: ['shipped', 'delivered', 'cancelled'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
  refunded: ['refunded'],
};

/**
 * Validates order ID route parameter.
 */
export const validateOrderId = (req, res, next) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim()) {
    return next(new AppError('Invalid order identifier.', 400));
  }
  req.params.id = id.trim();
  next();
};

/**
 * Validates payload for order status updates.
 * Unknown statuses return HTTP 400 Bad Request.
 */
export const validateOrderStatusPayload = (req, res, next) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return next(new AppError('Request body must be a valid JSON object.', 400));
  }

  const { status, trackingNumber, notes, reason } = req.body;

  if (status === undefined || status === null || typeof status !== 'string' || !status.trim()) {
    return next(new AppError('Order status is required and must be a valid non-empty string.', 400));
  }

  const cleanStatus = status.trim().toLowerCase();

  if (!ORDER_STATUSES.includes(cleanStatus)) {
    return next(
      new AppError(
        `Invalid order status: "${status}". Permitted statuses are: ${ORDER_STATUSES.join(', ')}`,
        400
      )
    );
  }

  if (cleanStatus === 'refunded') {
    return next(
      new AppError(
        'Orders cannot be marked "refunded" directly via status update. Process refunds through /api/payments/:id/refund so payment and inventory states stay synchronized.',
        400
      )
    );
  }

  if (trackingNumber !== undefined && trackingNumber !== null) {
    if (typeof trackingNumber !== 'string') {
      return next(new AppError('trackingNumber must be a string.', 400));
    }
    if (trackingNumber.length > 100) {
      return next(new AppError('trackingNumber cannot exceed 100 characters.', 400));
    }
  }

  if (notes !== undefined && notes !== null && typeof notes !== 'string') {
    return next(new AppError('notes must be a string.', 400));
  }

  if (reason !== undefined && reason !== null && typeof reason !== 'string') {
    return next(new AppError('reason must be a string.', 400));
  }

  if (req.body.restock !== undefined && req.body.restock !== null && typeof req.body.restock !== 'boolean') {
    return next(new AppError('restock must be a boolean flag.', 400));
  }

  req.body.status = cleanStatus;
  next();
};
