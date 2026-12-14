import * as Order from '../models/orderModel.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';

export const create = asyncHandler(async (req, res) => {
  // Never pass client financial totals or client-supplied userId into order creation
  const order = await Order.create(req.user.id, {
    items: req.body.items,
    addressId: req.body.addressId ?? null,
    deliveryType: req.body.deliveryType,
    shippingAddress: req.body.shippingAddress ?? null,
    couponCode: req.body.couponCode ?? null,
    notes: req.body.notes ?? null,
  });
  res.status(201).json({ success: true, data: order });
});

export const listMine = asyncHandler(async (req, res) => {
  const orders = await Order.listMine(req.user.id);
  res.json({ success: true, data: orders });
});

export const getById = asyncHandler(async (req, res) => {
  const isSuper = req.user?.role === 'admin';
  const { id } = req.params;

  const order = await Order.getById(id, isSuper ? null : req.user.id);
  if (!order) {
    if (!isSuper) {
      const anyOrder = await Order.getById(id, null);
      if (anyOrder && anyOrder.user_id !== req.user.id) {
        throw new AppError('You do not have permission to access this order', 403);
      }
    }
    throw new AppError('Order not found', 404);
  }
  res.json({ success: true, data: order });
});

export const list = asyncHandler(async (req, res) => {
  const { status, search } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const result = await Order.listAll({ status, search, page, limit });
  res.json({
    success: true,
    data: result.items,
    meta: {
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    },
  });
});

export const updateStatus = asyncHandler(async (req, res) => {
  const order = await Order.updateStatus(req.params.id, {
    status: req.body.status,
    trackingNumber: req.body.trackingNumber,
    notes: req.body.notes,
    reason: req.body.reason,
    restock: req.body.restock,
    actorId: req.user?.id,
    actorRole: req.user?.role || 'admin',
    reqIp: req.ip,
  });
  res.json({ success: true, data: order });
});

export const cancel = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { reason, explanation, notes, restock = null } = req.body || {};

  const { order, alreadyCancelled } = await Order.cancel(id, {
    actorId: req.user?.id,
    actorRole: req.user?.role || 'customer',
    reason,
    explanation,
    notes,
    reqIp: req.ip,
    restock: req.user?.role === 'admin' ? restock : null,
  });

  if (alreadyCancelled) {
    return res.json({
      success: true,
      data: order,
      message: 'Order is already cancelled',
    });
  }

  res.json({
    success: true,
    data: order,
    message: 'Order cancelled successfully and reserved inventory released',
  });
});
