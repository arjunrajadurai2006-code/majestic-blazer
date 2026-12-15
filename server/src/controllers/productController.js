import * as Product from '../models/productModel.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';

export const list = asyncHandler(async (req, res) => {
  const { type, category, search, color, material, fit, size, minPrice, maxPrice, featured, sort } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 12));
  const includeInactive = req.query.all === 'true' && req.user?.role === 'admin';

  const { items, total } = await Product.list({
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
    sort,
    page,
    limit,
    includeInactive,
  });

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  res.json({
    success: true,
    data: items,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  });
});

export const getBySlug = asyncHandler(async (req, res) => {
  const product = await Product.findBySlug(req.params.slug);
  if (!product) throw new AppError('Product not found', 404);
  const related = await Product.getRelated(product.id, product.category_id, 4);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({ success: true, data: { ...product, related } });
});

export const getById = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product || (!product.is_active && req.user?.role !== 'admin')) {
    throw new AppError('Product not found', 404);
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({ success: true, data: product });
});

export const create = asyncHandler(async (req, res) => {
  const id = await Product.create(req.body);
  const product = await Product.findById(id);
  res.status(201).json({ success: true, data: product });
});

export const update = asyncHandler(async (req, res) => {
  const id = await Product.update(req.params.id, req.body);
  if (!id) throw new AppError('Product not found', 404);
  const product = await Product.findById(id);
  res.json({ success: true, data: product });
});

export const updateStatus = asyncHandler(async (req, res) => {
  if (typeof req.body?.isActive !== 'boolean') {
    throw new AppError('isActive boolean is required', 400);
  }
  const id = await Product.updateStatus(req.params.id, req.body.isActive);
  if (!id) throw new AppError('Product not found', 404);
  const product = await Product.findById(id);
  res.json({
    success: true,
    data: product,
    message: product.is_active ? 'Product is now Active on storefront' : 'Product is now Hidden from storefront',
  });
});

export const remove = asyncHandler(async (req, res) => {
  const result = await Product.remove(req.params.id, {
    actorId: req.user?.id || null,
    reqIp: req.ip || null,
  });
  if (!result) throw new AppError('Product not found', 404);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    success: true,
    archived: false,
    deleted: true,
    data: {
      id: result.id,
      name: result.name,
      slug: result.slug,
    },
    message: `Product "${result.name}" permanently deleted (historical orders preserved)`,
  });
});
