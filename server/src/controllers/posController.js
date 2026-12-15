import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import * as User from '../models/userModel.js';
import * as Coupon from '../models/couponModel.js';
import * as Reservation from '../models/reservationModel.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';

const POS_PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer'];

const METHOD_SIGNATURE_MAP = {
  Cash: 'pos_cash',
  UPI: 'pos_upi',
  Card: 'pos_card',
  'Bank Transfer': 'pos_bank_transfer',
};

function formatPosMethodFromPayment(payment) {
  const sig = payment?.provider_signature || '';
  if (sig === 'pos_cash') return 'Cash';
  if (sig === 'pos_upi') return 'UPI';
  if (sig === 'pos_card') return 'Card';
  if (sig === 'pos_bank_transfer') return 'Bank Transfer';
  if (payment?.provider === 'cod') return 'Cash on Delivery';
  if (payment?.provider === 'razorpay') return 'Razorpay';
  return payment?.provider || 'Manual';
}

export const listProducts = asyncHandler(async (req, res) => {
  const search = (req.query.search || '').trim();
  const params = [];
  let searchFilter = '';

  if (search) {
    params.push(`%${search}%`);
    searchFilter = `AND (
      p.name ILIKE $1
      OR p.color ILIKE $1
      OR EXISTS (SELECT 1 FROM product_variants pv2 WHERE pv2.product_id = p.id AND pv2.sku ILIKE $1)
    )`;
  }

  const { rows: products } = await pool.query(
    `SELECT p.id, p.name, p.slug, p.color, p.material, p.sale_price, p.original_price,
       c.name AS category_name,
       img.url AS image_url
     FROM products p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN LATERAL (
       SELECT url FROM product_images i
       WHERE i.product_id = p.id
       ORDER BY i.is_primary DESC, i.sort_order
       LIMIT 1
     ) img ON true
     WHERE p.is_active = true AND p.is_purchasable = true
     ${searchFilter}
     ORDER BY p.is_featured DESC, p.name ASC
     LIMIT 60`,
    params
  );

  if (!products.length) {
    return res.json({ success: true, data: [] });
  }

  const productIds = products.map((p) => p.id);
  const { rows: variants } = await pool.query(
    `SELECT pv.id, pv.product_id, pv.sku, pv.size, pv.stock_quantity AS physical_stock,
       GREATEST(0, pv.stock_quantity - COALESCE((
         SELECT SUM(ir.quantity)
         FROM inventory_reservations ir
         WHERE ir.variant_id = pv.id
           AND ir.status = 'active'
           AND ir.expires_at > NOW()
       ), 0)) AS available_stock
     FROM product_variants pv
     WHERE pv.product_id = ANY($1::int[])
     ORDER BY pv.id ASC`,
    [productIds]
  );

  const variantsByProduct = new Map();
  for (const v of variants) {
    const list = variantsByProduct.get(v.product_id) || [];
    list.push({
      id: v.id,
      sku: v.sku,
      size: v.size,
      physical_stock: Number(v.physical_stock || 0),
      stock_quantity: Number(v.available_stock || 0),
    });
    variantsByProduct.set(v.product_id, list);
  }

  const enriched = products.map((p) => ({
    ...p,
    variants: variantsByProduct.get(p.id) || [],
  }));

  res.json({ success: true, data: enriched });
});

export const listCustomers = asyncHandler(async (req, res) => {
  const { search = '', limit = 25 } = req.query;
  const result = await User.listCustomers({
    search,
    page: 1,
    limit: Math.min(50, Math.max(1, Number(limit) || 25)),
  });
  res.json({ success: true, data: result.items, meta: { total: result.total } });
});

export const registerCustomer = asyncHandler(async (req, res) => {
  const fullName = String(req.body?.fullName || '').trim();
  const rawEmail = req.body?.email;
  const email = rawEmail && String(rawEmail).trim() ? String(rawEmail).trim().toLowerCase() : null;
  const phone = String(req.body?.phone || '').trim();

  if (fullName.length < 2) {
    throw new AppError('Customer full name must be at least 2 characters', 400);
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('Please provide a valid customer email address', 400);
  }
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    throw new AppError('Please provide a valid 10-15 digit customer phone number', 400);
  }

  if (email) {
    const { rows: dupEmail } = await pool.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [email]);
    if (dupEmail.length) {
      throw new AppError('A customer with this email address already exists', 409);
    }
  }

  const { rows: dupPhone } = await pool.query(
    "SELECT id FROM users WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $1 LIMIT 1",
    [phoneDigits]
  );
  if (dupPhone.length) {
    throw new AppError('A customer with this phone number already exists', 409);
  }

  const randomSecret = crypto.randomBytes(16).toString('hex');
  const passwordHash = await bcrypt.hash(randomSecret, 10);
  const newId = await User.create({
    fullName,
    email,
    phone,
    passwordHash,
    role: 'customer',
  });
  const created = await User.findById(newId);

  res.status(201).json({
    success: true,
    data: { ...created, orders_count: 0 },
    message: 'Customer registered successfully',
  });
});

export const createSale = asyncHandler(async (req, res) => {
  const {
    customerId,
    items,
    paymentMethod,
    paymentStatus = 'paid',
    transactionRef = '',
    couponCode = '',
    manualDiscount = 0,
    notes = '',
    clientRequestId = '',
  } = req.body || {};

  if (!customerId || !Number.isInteger(Number(customerId)) || Number(customerId) <= 0) {
    throw new AppError('A registered customer must be selected for POS sales', 400);
  }
  if (!Array.isArray(items) || !items.length) {
    throw new AppError('POS sale must include at least one product item', 400);
  }
  if (!POS_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new AppError(`Invalid POS payment method. Allowed: ${POS_PAYMENT_METHODS.join(', ')}`, 400);
  }
  if (!['paid', 'pending'].includes(paymentStatus)) {
    throw new AppError('Payment status must be either paid or pending', 400);
  }

  const cleanRef = String(transactionRef || '').trim().slice(0, 120);
  const cleanRequestId = String(clientRequestId || '').trim().slice(0, 100);
  const cleanNotes = String(notes || '').trim().slice(0, 400);

  if (paymentMethod === 'UPI' && paymentStatus === 'paid' && cleanRef.length < 4) {
    throw new AppError('A valid UPI transaction / reference ID (at least 4 characters) is required to confirm a paid UPI sale', 400);
  }

  // Merge duplicate variantIds in payload so stock checks sum cleanly
  const mergedMap = new Map();
  for (const rawItem of items) {
    const variantId = Number(rawItem?.variantId);
    const qty = Number(rawItem?.quantity);
    if (!Number.isInteger(variantId) || variantId <= 0 || !Number.isInteger(qty) || qty <= 0) {
      throw new AppError('Each POS item must have a valid variantId and positive integer quantity', 400);
    }
    mergedMap.set(variantId, (mergedMap.get(variantId) || 0) + qty);
  }
  const normalizedItems = Array.from(mergedMap.entries()).map(([variantId, quantity]) => ({ variantId, quantity }));

  // Duplicate submission guard via clientRequestId
  if (cleanRequestId) {
    const { rows: existingAudit } = await pool.query(
      "SELECT entity_id FROM audit_logs WHERE action = 'POS_SALE_CREATED' AND details->>'clientRequestId' = $1 LIMIT 1",
      [cleanRequestId]
    );
    if (existingAudit.length) {
      const existingOrderId = Number(existingAudit[0].entity_id);
      const { rows: [ord] } = await pool.query('SELECT * FROM orders WHERE id = $1 LIMIT 1', [existingOrderId]);
      const { rows: [pay] } = await pool.query('SELECT * FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1', [existingOrderId]);
      const { rows: [inv] } = await pool.query('SELECT * FROM invoices WHERE order_id = $1 ORDER BY id DESC LIMIT 1', [existingOrderId]);
      if (ord) {
        return res.json({
          success: true,
          duplicate: true,
          data: { order: ord, payment: pay || null, invoice: inv || null },
          message: 'POS sale already recorded',
        });
      }
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Verify registered customer exists & is active
    const { rows: custRows } = await client.query(
      "SELECT id, full_name, email, phone, role, is_active FROM users WHERE id = $1 AND role = 'customer' LIMIT 1",
      [Number(customerId)]
    );
    const customer = custRows[0];
    if (!customer || !customer.is_active) {
      throw new AppError('Selected customer account was not found or is inactive', 404);
    }

    // 2. Lock variants, check available stock, and compute server-side subtotal
    let subtotal = 0;
    const validatedItems = [];
    for (const item of normalizedItems) {
      const { rows: vRows } = await client.query(
        `SELECT pv.*, p.name AS product_name, p.slug AS product_slug,
           p.color AS product_color, p.material AS product_material,
           p.sale_price, p.is_purchasable, p.is_active,
           (SELECT url FROM product_images img WHERE img.product_id = p.id ORDER BY img.is_primary DESC, img.sort_order ASC LIMIT 1) AS product_image_url
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id
         WHERE pv.id = $1 FOR UPDATE`,
        [item.variantId]
      );
      const variant = vRows[0];
      if (!variant || !variant.is_active || !variant.is_purchasable) {
        throw new AppError('One of the selected products is not available for sale', 400);
      }

      const { rows: rRows } = await client.query(
        `SELECT COALESCE(SUM(quantity), 0) AS reserved_quantity
         FROM inventory_reservations
         WHERE variant_id = $1 AND status = 'active' AND expires_at > NOW()`,
        [variant.id]
      );
      const activeReserved = Number(rRows[0]?.reserved_quantity || 0);
      const availableStock = Number(variant.stock_quantity || 0) - activeReserved;

      if (availableStock < item.quantity) {
        throw new AppError(
          `Insufficient stock for "${variant.product_name}" (Size: ${variant.size}). Available: ${Math.max(0, availableStock)}`,
          400
        );
      }

      const unitPrice = Number(variant.sale_price);
      const lineTotal = Number((unitPrice * item.quantity).toFixed(2));
      subtotal += lineTotal;
      validatedItems.push({
        productId: variant.product_id,
        variantId: variant.id,
        productName: variant.product_name,
        productSlug: variant.product_slug,
        productImageUrl: variant.product_image_url || null,
        sku: variant.sku,
        size: variant.size,
        color: variant.product_color || null,
        material: variant.product_material || null,
        quantity: item.quantity,
        unitPrice,
        discountAmount: 0,
        taxAmount: 0,
        lineTotal,
      });
    }
    subtotal = Math.round(subtotal * 100) / 100;

    // 3. Validate discount / coupon server-side
    let discount = 0;
    let appliedCoupon = null;
    if (couponCode && String(couponCode).trim()) {
      const couponRes = await Coupon.validate(String(couponCode).trim(), subtotal);
      discount = Number(couponRes.discountAmount || 0);
      appliedCoupon = couponRes.code;
      await client.query(
        'UPDATE coupons SET times_used = times_used + 1 WHERE UPPER(code) = $1',
        [appliedCoupon.toUpperCase()]
      );
    } else if (manualDiscount !== undefined && manualDiscount !== null && String(manualDiscount).trim() !== '' && Number(manualDiscount) !== 0) {
      const parsedDisc = Number(manualDiscount);
      if (Number.isNaN(parsedDisc) || parsedDisc < 0 || parsedDisc > subtotal) {
        throw new AppError('Discount must be between 0 and the sale subtotal', 400);
      }
      discount = Math.round(parsedDisc * 100) / 100;
    }

    // 4. Compute GST from stored store_settings.tax_percentage
    const { rows: taxRows } = await client.query(
      `SELECT COALESCE(
         (SELECT value FROM store_settings WHERE key = 'tax_percentage' LIMIT 1),
         '0'
       ) AS value`
    );
    const taxRate = Math.max(0, Number(taxRows[0]?.value || 0) || 0);
    const taxableAmount = Math.max(0, subtotal - discount);
    const tax = Math.round(((taxableAmount * taxRate) / 100) * 100) / 100;
    const shipping = 0;
    const total = Math.max(0, Math.round((taxableAmount + tax) * 100) / 100);
    if (!Number.isFinite(total) || total <= 0) {
      throw new AppError('POS sale payable total must be greater than zero', 400);
    }

    // 5. Insert POS order (delivery_type = 'pos', MB-POS-* order number)
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const tsPart = Date.now().toString().slice(-6);
    const orderNumber = `MB-POS-${tsPart}-${randomSuffix}`;
    const orderStatus = paymentStatus === 'paid' ? 'delivered' : 'pending';
    const noteParts = [
      `POS Walk-in Sale`,
      `Method: ${paymentMethod}`,
      cleanRef ? `Ref: ${cleanRef}` : null,
      appliedCoupon ? `Coupon: ${appliedCoupon}` : null,
      cleanNotes || null,
    ].filter(Boolean);

    const { rows: [order] } = await client.query(
      `INSERT INTO orders (
        order_number, user_id, address_id, delivery_type, shipping_address,
        subtotal, discount, tax, shipping, total, status, notes
      ) VALUES ($1, $2, NULL, 'pos', $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *`,
      [
        orderNumber,
        customer.id,
        'In-Store POS Sale — Sathy Road, Kurumbampalayam, Coimbatore - 641107',
        subtotal,
        discount,
        tax,
        shipping,
        total,
        orderStatus,
        noteParts.join(' | '),
      ]
    );

    for (const item of validatedItems) {
      await client.query(
        `INSERT INTO order_items (
           order_id, product_id, variant_id, quantity, unit_price,
           product_name, product_slug, product_image_url, sku, size, color, material,
           image_url, discount_amount, tax_amount, line_total
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          order.id,
          item.productId,
          item.variantId,
          item.quantity,
          item.unitPrice,
          item.productName,
          item.productSlug,
          item.productImageUrl,
          item.sku,
          item.size,
          item.color,
          item.material,
          item.productImageUrl,
          item.discountAmount,
          item.taxAmount,
          item.lineTotal,
        ]
      );
    }

    // 6. Reuse existing safe inventory reservation + confirmation deduction logic
    await Reservation.reserveInventory(
      { userId: customer.id, orderId: order.id, items: validatedItems, expiryMinutes: 15 },
      client
    );

    const methodSlug = METHOD_SIGNATURE_MAP[paymentMethod];
    const providerOrderId = `POS-${methodSlug.toUpperCase()}-${Date.now()}`;
    const providerPaymentId = cleanRef || `${methodSlug}_${tsPart}_${randomSuffix}`;
    const dbPaymentStatus = paymentStatus === 'paid' ? 'paid' : 'created';

    const { rows: [payment] } = await client.query(
      `INSERT INTO payments (
        order_id, user_id, provider, provider_order_id, provider_payment_id,
        provider_signature, amount, currency, status, refund_amount
      ) VALUES ($1, $2, 'manual', $3, $4, $5, $6, 'INR', $7, 0)
      RETURNING *`,
      [order.id, customer.id, providerOrderId, providerPaymentId, methodSlug, total, dbPaymentStatus]
    );

    if (paymentStatus === 'paid') {
      await Reservation.confirmReservationsForOrder(order.id, payment.id, client);
    }

    // 7. Create linked Invoice record
    const invoiceNumber = `INV-${tsPart}-${randomSuffix}`;
    const invoiceData = {
      channel: 'pos',
      orderNumber,
      customerDetails: {
        userId: customer.id,
        fullName: customer.full_name,
        email: customer.email,
        phone: customer.phone,
      },
      paymentMethod,
      paymentStatus: dbPaymentStatus,
      transactionRef: cleanRef || null,
      subtotal,
      discount,
      taxRate,
      tax,
      shipping: 0,
      total,
      items: validatedItems,
    };

    const { rows: [invoice] } = await client.query(
      `INSERT INTO invoices (invoice_number, order_id, amount, invoice_data)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [invoiceNumber, order.id, total, JSON.stringify(invoiceData)]
    );

    // 8. Audit log (also serves idempotency check)
    await client.query(
      `INSERT INTO audit_logs (
        user_id, action, entity_type, entity_id, details, ip_address, created_at
      ) VALUES ($1, 'POS_SALE_CREATED', 'orders', $2, $3, $4, CURRENT_TIMESTAMP)`,
      [
        req.user.id,
        String(order.id),
        JSON.stringify({
          orderId: order.id,
          orderNumber,
          invoiceNumber,
          customerId: customer.id,
          paymentMethod,
          paymentStatus: dbPaymentStatus,
          total,
          clientRequestId: cleanRequestId || null,
        }),
        req.ip || null,
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      data: {
        order,
        payment: { ...payment, display_method: paymentMethod },
        invoice,
        customer,
      },
      message: `POS sale ${orderNumber} completed successfully`,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

export const listSales = asyncHandler(async (req, res) => {
  const search = (req.query.search || '').trim();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const params = [];
  let searchSql = '';

  if (search) {
    params.push(`%${search}%`);
    searchSql = `AND (
      o.order_number ILIKE $1
      OR u.full_name ILIKE $1
      OR u.phone ILIKE $1
      OR u.email ILIKE $1
      OR inv.invoice_number ILIKE $1
    )`;
  }

  params.push(limit);

  const { rows } = await pool.query(
    `SELECT o.id, o.order_number, o.total, o.subtotal, o.discount, o.tax, o.status AS sale_status,
       o.delivery_type, o.notes, o.created_at,
       u.id AS customer_id, u.full_name AS customer_name, u.phone AS customer_phone, u.email AS customer_email,
       pay.id AS payment_id, pay.provider, pay.provider_payment_id, pay.provider_signature, pay.status AS payment_status,
       inv.id AS invoice_id, inv.invoice_number,
       (SELECT COALESCE(json_agg(json_build_object(
         'productName', COALESCE(oi.product_name, p.name, 'Deleted Product'),
         'size', COALESCE(oi.size, pv.size),
         'sku', COALESCE(oi.sku, pv.sku),
         'quantity', oi.quantity,
         'unitPrice', oi.unit_price
       ) ORDER BY oi.id), '[]'::json)
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN product_variants pv ON pv.id = oi.variant_id
       WHERE oi.order_id = o.id) AS items
     FROM orders o
     JOIN users u ON u.id = o.user_id
     LEFT JOIN LATERAL (
       SELECT * FROM payments p2 WHERE p2.order_id = o.id ORDER BY p2.id DESC LIMIT 1
     ) pay ON true
     LEFT JOIN LATERAL (
       SELECT * FROM invoices i2 WHERE i2.order_id = o.id ORDER BY i2.id DESC LIMIT 1
     ) inv ON true
     WHERE (o.delivery_type = 'pos' OR o.order_number LIKE 'MB-POS-%')
     ${searchSql}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $${params.length}`,
    params
  );

  const enriched = rows.map((r) => ({
    ...r,
    payment_method: formatPosMethodFromPayment(r),
  }));

  res.json({ success: true, data: enriched });
});
