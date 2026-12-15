import { pool } from '../config/db.js';
import QRCode from 'qrcode';
import * as Order from '../models/orderModel.js';
import { generateInvoicePdf } from '../utils/pdfInvoice.js';
import { generateThermalReceiptPdf } from '../utils/thermalReceiptPdf.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';

const POS_OFFLINE_SIGNATURES = new Set(['pos_cash', 'pos_upi', 'pos_card', 'pos_bank_transfer']);

function isOfflinePosPayment(order, payment) {
  return (
    order?.delivery_type === 'pos' ||
    POS_OFFLINE_SIGNATURES.has(payment?.provider_signature || '')
  );
}

function resolvePaymentMethodLabel(payment) {
  const sig = payment?.provider_signature || '';
  if (sig === 'pos_cash') return 'Cash';
  if (sig === 'pos_upi') return 'UPI';
  if (sig === 'pos_card') return 'Card';
  if (sig === 'pos_bank_transfer') return 'Bank Transfer';
  if (payment?.provider === 'cod') return 'Cash on Delivery';
  if (payment?.provider === 'razorpay') return 'Razorpay';
  return payment?.provider || 'N/A';
}

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

async function findInvoiceByIdentifier(id, lookupType = null) {
  const raw = String(id || '').trim();
  const isNumeric = /^\d+$/.test(raw);
  let sql;
  if (lookupType === 'invoice') {
    sql = isNumeric
      ? `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE i.id = $1 LIMIT 1`
      : `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE i.invoice_number = $1 LIMIT 1`;
  } else if (lookupType === 'order') {
    sql = isNumeric
      ? `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE i.order_id = $1 ORDER BY i.id DESC LIMIT 1`
      : `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE o.order_number = $1 ORDER BY i.id DESC LIMIT 1`;
  } else {
    sql = isNumeric
      ? `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE i.id = $1 OR i.order_id = $1 ORDER BY (CASE WHEN i.id = $1 THEN 0 ELSE 1 END), i.id DESC LIMIT 1`
      : `SELECT i.*, o.user_id, o.order_number FROM invoices i LEFT JOIN orders o ON o.id = i.order_id WHERE i.invoice_number = $1 OR o.order_number = $1 ORDER BY (CASE WHEN i.invoice_number = $1 THEN 0 ELSE 1 END), i.id DESC LIMIT 1`;
  }
  const { rows } = await pool.query(sql, [isNumeric ? Number(raw) : raw]);
  return rows[0] || null;
}

export const getByNumberOrId = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const lookupType = req.query.type === 'invoice' || req.query.type === 'order' ? req.query.type : null;
  const invoice = await findInvoiceByIdentifier(id, lookupType);
  if (!invoice) throw new AppError('Invoice not found', 404);

  const isOwner = Number(invoice.user_id) === Number(req.user?.id);
  const isAdmin = req.user?.role === 'admin';
  if (!isAdmin && !isOwner) {
    throw new AppError('You do not have permission to access this invoice', 403);
  }

  setNoCacheHeaders(res);
  res.json({ success: true, data: invoice });
});

export const downloadPdf = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const lookupType = req.query.type === 'invoice' || req.query.type === 'order' ? req.query.type : null;
  const invoice = await findInvoiceByIdentifier(id, lookupType);
  if (!invoice) throw new AppError('Invoice not found', 404);

  const isOwner = Number(invoice.user_id) === Number(req.user?.id);
  const isAdmin = req.user?.role === 'admin';
  if (!isAdmin && !isOwner) {
    throw new AppError('You do not have permission to access this invoice', 403);
  }

  let invoicePayload;

  if (invoice.order_id) {
    const order = await Order.getById(invoice.order_id, isAdmin ? null : req.user.id);
    if (!order) throw new AppError('Associated order not found', 404);
    if (!isAdmin && Number(order.user_id) !== Number(req.user.id)) {
      throw new AppError('You do not have permission to access this invoice', 403);
    }
    const { rows: invPayRows } = await pool.query(
      'SELECT * FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1',
      [order.id]
    );
    const latestPay = invPayRows[0] || null;
    const offlinePos = isOfflinePosPayment(order, latestPay);
    const resolvedPayStatus =
      order.status === 'cancelled'
        ? 'cancelled'
        : latestPay?.status === 'paid'
          ? 'paid'
          : offlinePos
            ? 'not paid'
            : latestPay?.status === 'created'
              ? 'pending'
              : 'paid';

    invoicePayload = {
      invoiceNumber: invoice.invoice_number,
      issuedAt: invoice.issued_at,
      type: 'purchase',
      orderOrBookingNumber: order.order_number,
      customer: {
        name: order.customer_name,
        email: order.customer_email,
        phone: order.customer_phone,
        address: order.shipping_address || (order.line1 ? `${order.line1}, ${order.city}, ${order.state} - ${order.pincode}` : 'Store Pickup'),
      },
      items: (order.items || []).map((it) => ({
        name: it.productName,
        size: it.size,
        sku: it.sku,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
      })),
      financials: {
        subtotal: order.subtotal,
        discount: order.discount,
        tax: order.tax,
        shipping: order.shipping,
        total: order.total,
      },
      payment: {
        method: resolvePaymentMethodLabel(latestPay),
        status: resolvedPayStatus,
      },
    };
  } else {
    // Legacy invoice record without direct order_id pointer — restore from invoice_data snapshot if available
    const snap = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
    const snapItems = Array.isArray(snap.items) ? snap.items : [];
    invoicePayload = {
      invoiceNumber: invoice.invoice_number,
      issuedAt: invoice.issued_at,
      type: 'purchase',
      orderOrBookingNumber: snap.orderNumber || invoice.invoice_number,
      customer: {
        name: snap.customerName || snap.customer || 'Patron',
        email: snap.customerEmail || '',
        phone: snap.customerPhone || '',
        address: snap.shippingAddress || 'Atelier Archive',
      },
      items: snapItems.map((it) => ({
        name: it.productName || it.name || 'Tailored Blazer',
        size: it.size || '',
        sku: it.sku || '',
        quantity: Number(it.quantity || 1),
        unitPrice: Number(it.unitPrice || it.unit_price || 0),
      })),
      financials: {
        subtotal: Number(snap.subtotal ?? invoice.amount ?? 0),
        discount: Number(snap.discount ?? 0),
        tax: Number(snap.tax ?? 0),
        shipping: Number(snap.shipping ?? 0),
        total: Number(snap.total ?? invoice.amount ?? 0),
      },
      payment: {
        status: 'paid',
      },
    };
  }

  const pdfBuffer = await generateInvoicePdf(invoicePayload);
  const refNumber = invoicePayload?.orderOrBookingNumber || invoice.invoice_number;
  const filename = `Majestic-Blazer-Invoice-${refNumber}.pdf`;
  setNoCacheHeaders(res);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  res.send(pdfBuffer);
});

export const list = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const search = String(req.query.search || '').trim();
  const offset = (page - 1) * limit;

  const params = [];
  let whereSql = '';
  if (search) {
    params.push(`%${search}%`);
    whereSql = 'WHERE (i.invoice_number ILIKE $1 OR o.order_number ILIKE $1 OR u.full_name ILIKE $1)';
  }

  const countRes = await pool.query(
    `SELECT COUNT(*) AS total
     FROM invoices i
     LEFT JOIN orders o ON o.id = i.order_id
     LEFT JOIN users u ON u.id = o.user_id
     ${whereSql}`,
    params
  );
  const total = Number(countRes.rows[0]?.total || 0);

  const queryParams = [...params, limit, offset];
  const { rows: items } = await pool.query(
    `SELECT i.*, o.order_number,
       u.full_name AS customer_name
     FROM invoices i
     LEFT JOIN orders o ON o.id = i.order_id
     LEFT JOIN users u ON u.id = o.user_id
     ${whereSql}
     ORDER BY i.issued_at DESC, i.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    queryParams
  );

  res.json({
    success: true,
    data: items,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

/**
 * Prepares the complete thermal receipt billing payload for an order or invoice.
 * Reuses existing invoice numbers and calculates actual payment and balance states.
 * 
 * @param {string|number} id - Order ID, Order Number, Invoice ID, or Invoice Number
 * @returns {Promise<Object>}
 */
export async function getThermalReceiptData(id, lookupType = null) {
  const raw = String(id || '').trim();
  const isNumeric = /^\d+$/.test(raw);
  let orderId = null;

  if (lookupType === 'invoice') {
    // Explicit Invoice lookup (used by Invoices Archive)
    const invoiceSql = isNumeric
      ? 'SELECT order_id FROM invoices WHERE id = $1 LIMIT 1'
      : 'SELECT order_id FROM invoices WHERE invoice_number = $1 LIMIT 1';
    const { rows: invRows } = await pool.query(invoiceSql, [isNumeric ? parseInt(raw, 10) : raw]);
    if (invRows.length > 0 && invRows[0].order_id) {
      orderId = invRows[0].order_id;
    }
  } else {
    // 1. Prioritize direct Order lookup (since Admin Orders page passes order.id or order_number)
    if (isNumeric) {
      const { rows: ordRows } = await pool.query(
        'SELECT id FROM orders WHERE id = $1 LIMIT 1',
        [parseInt(raw, 10)]
      );
      if (ordRows.length > 0) {
        orderId = ordRows[0].id;
      }
    } else {
      const { rows: ordRows } = await pool.query(
        'SELECT id FROM orders WHERE order_number = $1 LIMIT 1',
        [raw]
      );
      if (ordRows.length > 0) {
        orderId = ordRows[0].id;
      }
    }

    // 2. If not found by direct order ID/number and not forced to 'order', check invoices table
    if (!orderId && lookupType !== 'order') {
      const invoiceSql = isNumeric
        ? 'SELECT order_id FROM invoices WHERE id = $1 OR order_id = $1 ORDER BY id DESC LIMIT 1'
        : 'SELECT order_id FROM invoices WHERE invoice_number = $1 ORDER BY id DESC LIMIT 1';
      const { rows: invRows } = await pool.query(invoiceSql, [isNumeric ? parseInt(raw, 10) : raw]);
      if (invRows.length > 0 && invRows[0].order_id) {
        orderId = invRows[0].order_id;
      }
    }
  }

  if (!orderId) {
    throw new AppError('Order or invoice not found', 404);
  }

  const order = await Order.getById(orderId);
  if (!order) {
    throw new AppError('Order record not found', 404);
  }

  // 3. Ensure a persistent, unique invoice number without duplicates
  let invoiceNumber = order.invoice_number;
  if (!invoiceNumber) {
    const existingInv = await pool.query(
      'SELECT invoice_number FROM invoices WHERE order_id = $1 ORDER BY id DESC LIMIT 1',
      [order.id]
    );
    if (existingInv.rows.length > 0) {
      invoiceNumber = existingInv.rows[0].invoice_number;
    } else {
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${randomSuffix}`;
      await pool.query(
        `INSERT INTO invoices (invoice_number, order_id, amount, invoice_data)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (invoice_number) DO NOTHING`,
        [
          invoiceNumber,
          order.id,
          order.total,
          JSON.stringify({
            orderNumber: order.order_number,
            customerName: order.customer_name,
            total: order.total,
          }),
        ]
      );
    }
  }

  // 4. Retrieve real payment records to compute accurate Received and Outstanding Balance
  const { rows: payments } = await pool.query(
    'SELECT * FROM payments WHERE order_id = $1 ORDER BY id ASC',
    [order.id]
  );

  const total = Number(order.total || 0);
  const subtotal = Number(order.subtotal || order.subtotal_amount || total);
  const discount = Number(order.discount || order.discount_amount || 0);
  const tax = Number(order.tax || order.tax_amount || 0);
  const taxableAmount = Math.max(0, subtotal - discount);

  // Calculate actual paid payments sum (only status = 'paid' counts as received)
  const paidPayments = payments.filter((p) => p.status === 'paid');
  const paidSum = paidPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  let amountReceived = paidSum;
  let balanceAmount = Math.max(0, total - amountReceived);

  // If order was fully paid, ensure balance is exactly 0
  if (amountReceived >= total && total > 0) {
    balanceAmount = 0;
  }

  // 5. Structure line items with full names, quantities, and decimal-safe rates
  const items = (order.items || []).map((it, idx) => {
    const qty = Number(it.quantity || 1);
    const unitPrice = Number(it.unitPrice || it.unit_price || 0);
    return {
      index: idx + 1,
      name: it.productName || it.product_name || 'Tailored Blazer',
      size: it.size || '',
      sku: it.sku || '',
      quantity: qty,
      unitPrice,
      lineTotal: qty * unitPrice,
    };
  });

  const resolvedPaymentStatus =
    order.status === 'cancelled'
      ? 'cancelled'
      : payments[0]?.status === 'paid'
        ? 'paid'
        : isOfflinePosPayment(order, payments[0])
          ? 'not paid'
          : (payments[0]?.status === 'created' ? 'pending' : (payments[0]?.status || order.payment?.status || 'pending'));

  const qrPayload = [
    'MAJESTIC BLAZER',
    `INV:${invoiceNumber}`,
    `ORD:${order.order_number}`,
    `AMT:INR ${total.toFixed(2)}`,
    `STATUS:${String(resolvedPaymentStatus).toUpperCase()}`,
  ].join(' | ');

  let qrCodeDataUrl = null;
  try {
    qrCodeDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 160,
      margin: 1,
      color: { dark: '#000000', light: '#FFFFFF' },
    });
  } catch {
    qrCodeDataUrl = null;
  }

  return {
    business: {
      name: 'MAJESTIC BLAZER',
      tagline: 'STYLE THAT SPEAKS',
      address: 'Majestic Blazer Shop – First Floor, Shop No. 99/6, Sathy Rd, Opp. to Saravana Bhavan Hotel, Kurumbapalayam, Coimbatore - 641107',
      phone: '+91 8903238882',
      email: 'contact@majesticblazer.com',
    },
    invoice: {
      title: 'BILL OF SUPPLY',
      invoiceNumber,
      orderNumber: order.order_number,
      orderId: order.id,
      date: new Date(order.created_at).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      customerName: order.shipping_name || order.customer_name || 'Valued Patron',
      customerPhone: order.shipping_phone || order.customer_phone || 'N/A',
      customerEmail: order.customer_email || '',
    },
    items,
    financials: {
      subtotal,
      discount,
      taxableAmount,
      tax,
      total,
      amountReceived,
      balanceAmount,
    },
    paymentInfo: {
      provider: resolvePaymentMethodLabel(payments[0]) !== 'N/A' ? resolvePaymentMethodLabel(payments[0]) : (order.payment?.provider || 'N/A'),
      status: resolvedPaymentStatus,
    },
    terms: [
      '1. Goods once sold will not be taken back or exchanged.',
      '2. All disputes are subject to Coimbatore jurisdiction only.',
    ],
    qrCodeDataUrl,
    footer: {
      thankYou: 'Thank you for your purchase.',
      tagline: '*** STYLE THAT SPEAKS ***',
    },
  };
}

/**
 * Controller: Get JSON structured thermal bill data
 * GET /api/invoices/:id/thermal-data
 */
export const getThermalData = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const lookupType = req.query.type === 'invoice' || req.query.type === 'order' ? req.query.type : null;
  const receiptData = await getThermalReceiptData(id, lookupType);
  setNoCacheHeaders(res);
  res.json({ success: true, data: receiptData });
});

/**
 * Controller: Download 80mm Thermal Receipt PDF
 * GET /api/invoices/:id/thermal-pdf
 */
export const downloadThermalPdf = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const lookupType = req.query.type === 'invoice' || req.query.type === 'order' ? req.query.type : null;
  const receiptData = await getThermalReceiptData(id, lookupType);
  const pdfBuffer = await generateThermalReceiptPdf(receiptData);

  const filename = `Majestic-Blazer-Thermal-${receiptData.invoice.invoiceNumber || id}.pdf`;
  setNoCacheHeaders(res);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  res.send(pdfBuffer);
});
