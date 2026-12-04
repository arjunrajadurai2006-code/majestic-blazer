import * as User from '../models/userModel.js';
import * as Order from '../models/orderModel.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';

export const list = asyncHandler(async (req, res) => {
  const { search } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const result = await User.listCustomers({ search, page, limit });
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

export const getById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('Customer not found', 404);
  const orders = await Order.listMine(user.id);
  res.json({
    success: true,
    data: {
      ...user,
      orders,
    },
  });
});

export const toggleActive = asyncHandler(async (req, res) => {
  const user = await User.updateActiveStatus(req.params.id, req.body.isActive);
  if (!user) throw new AppError('Customer not found', 404);
  res.json({ success: true, data: user });
});
