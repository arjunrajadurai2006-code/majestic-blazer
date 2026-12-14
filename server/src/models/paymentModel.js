import crypto from 'node:crypto';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import * as Reservation from './reservationModel.js';
import { applyConfirmedOrderRefundTransition } from './orderModel.js';

/**
 * Creates a Razorpay payment order.
 * Calculates amount strictly from database records (retail order).
 * Calls Razorpay API if keys configured, or generates a deterministic mock in dev.
 */
export const createRazorpayOrder = async ({
  orderId = null,
  userId = null,
  amount: manualAmount = null,
  receipt: customReceipt = null,
}) => {
  if (!env.razorpay.enabled) {
    throw new AppError('Online payments are currently unavailable. Please choose Cash on Delivery or Boutique Collection.', 503);
  }
  let payableAmount = 0;
  let receipt = customReceipt;
  let targetOrder = null;

  // 1. Resolve payable amount from trusted database records
  if (orderId) {
    const { rows: orderRows } = await pool.query('SELECT * FROM orders WHERE id = $1 LIMIT 1', [orderId]);
    targetOrder = orderRows[0];
    if (!targetOrder) throw new AppError('Order not found', 404);

    if (userId && targetOrder.user_id !== userId) {
      const { rows: userRows } = await pool.query('SELECT role FROM users WHERE id = $1 LIMIT 1', [userId]);
      if (userRows[0]?.role !== 'admin') {
        throw new AppError('You do not have permission to initiate payment for this order', 403);
      }
    }

    if (targetOrder.status === 'cancelled' || targetOrder.status === 'refunded') {
      throw new AppError(`Cannot initiate payment for a ${targetOrder.status} order`, 400);
    }
    if (targetOrder.status !== 'pending') {
      throw new AppError('This order has already been paid and confirmed', 400);
    }

    // Validate that order has a valid unexpired inventory reservation (15-min window)
    const resStatus = await Reservation.checkOrderReservationStatus(orderId);
    if (resStatus.isExpired) {
      throw new AppError('The 15-minute inventory reservation for this order has expired. Please re-order available items.', 400);
    }
    if (resStatus.isReleased) {
      throw new AppError('The inventory reservation for this order was cancelled or released.', 400);
    }

    payableAmount = Number(targetOrder.total);
    receipt = receipt || targetOrder.order_number;
  } else if (manualAmount) {
    if (userId) {
      const { rows: userRows } = await pool.query('SELECT role FROM users WHERE id = $1 LIMIT 1', [userId]);
      if (userRows[0]?.role !== 'admin') {
        throw new AppError('Order ID is required. Custom payment amounts can only be initiated by administrators.', 403);
      }
    } else {
      throw new AppError('Order ID is required to initiate payment.', 400);
    }
    payableAmount = Number(manualAmount);
    receipt = receipt || `rcpt_${Date.now()}`;
  } else {
    throw new AppError('Either orderId or a valid amount is required', 400);
  }

  if (!payableAmount || payableAmount <= 0) {
    throw new AppError('Payable amount must be greater than zero', 400);
  }

  const amountInPaise = Math.round(payableAmount * 100);
  if (amountInPaise < 100) {
    throw new AppError('Minimum payable amount is 100 paise (INR 1.00)', 400);
  }

  // Check if an existing paid payment already exists for this order
  if (orderId) {
    const { rows: existingPaid } = await pool.query(
      `SELECT * FROM payments 
       WHERE order_id = $1 AND status = 'paid' 
       LIMIT 1`,
      [orderId]
    );
    if (existingPaid.length) {
      throw new AppError('A completed payment already exists for this transaction', 400);
    }
  }

  let razorpayOrder;

  // 2. Official Razorpay API call when credentials exist and not in mock mode
  const useRealRazorpay = Boolean(
    env.razorpay.keyId &&
    env.razorpay.keySecret &&
    (!env.razorpay.mockMode || env.isProd)
  );

  if (useRealRazorpay) {
    try {
      const basicAuth = Buffer.from(`${env.razorpay.keyId}:${env.razorpay.keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountInPaise,
          currency: 'INR',
          receipt: String(receipt).slice(0, 40),
          notes: {
            orderId: orderId ? String(orderId) : undefined,
            userId: userId ? String(userId) : undefined,
          },
        }),
      });

      if (!rzpRes.ok) {
        const errData = await rzpRes.json().catch(() => ({}));
        throw new AppError(
          `Razorpay order gateway error: ${errData.error?.description || rzpRes.statusText}`,
          rzpRes.status === 401 ? 401 : 502
        );
      }

      razorpayOrder = await rzpRes.json();
    } catch (apiErr) {
      if (apiErr instanceof AppError) throw apiErr;
      throw new AppError(`Failed to reach Razorpay gateway: ${apiErr.message}`, 502);
    }
  } else {
    // 3. Explicit development-only offline mock mode
    if (env.isProd) {
      throw new AppError('Offline payment mock mode is strictly forbidden in production', 500);
    }

    const mockOrderId = `order_mock_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
    razorpayOrder = {
      id: mockOrderId,
      entity: 'order',
      amount: amountInPaise,
      currency: 'INR',
      receipt: String(receipt).slice(0, 40),
      status: 'created',
      mock: true,
      createdAt: Math.floor(Date.now() / 1000),
    };
  }

  // Record payment in database in 'created' state
  const { rows: paymentRows } = await pool.query(
    `INSERT INTO payments (
      order_id, user_id, provider, provider_order_id,
      amount, currency, status
    ) VALUES ($1, $2, $3, $4, $5, 'INR', 'created')
    RETURNING *`,
    [
      orderId || null,
      userId || null,
      razorpayOrder.mock ? 'manual' : 'razorpay',
      razorpayOrder.id,
      payableAmount,
    ]
  );

  return {
    ...razorpayOrder,
    order_id: razorpayOrder.id,
    paymentRecordId: paymentRows[0]?.id,
    key: env.razorpay.keyId || 'rzp_test_mock_key',
    keyId: env.razorpay.keyId || 'rzp_test_mock_key',
    mock: Boolean(razorpayOrder.mock),
    mockMode: env.razorpay.mockMode,
  };
};

/**
 * Verifies Razorpay HMAC SHA-256 signature using timing-safe cryptographic comparison.
 */
export const verifyRazorpaySignature = ({ orderId, paymentId, signature }) => {
  if (!orderId || !paymentId || !signature) return false;

  // In production, mock signatures are strictly rejected
  if (env.isProd) {
    if (!env.razorpay.keySecret) return false;
    try {
      const hmac = crypto.createHmac('sha256', env.razorpay.keySecret);
      hmac.update(`${orderId}|${paymentId}`);
      const expected = hmac.digest('hex');
      if (expected.length !== signature.length) return false;
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch {
      return false;
    }
  }

  // In development / test mode with live secret configured
  if (env.razorpay.keySecret && !env.razorpay.mockMode) {
    try {
      const hmac = crypto.createHmac('sha256', env.razorpay.keySecret);
      hmac.update(`${orderId}|${paymentId}`);
      const expected = hmac.digest('hex');
      if (expected.length !== signature.length) return false;
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch {
      return false;
    }
  }

  // Offline mock mode evaluation
  if (env.razorpay.mockMode) {
    // Explicit deterministic mock test failure signature
    if (signature === 'mock_sig_fail' || signature.includes('fail')) {
      return false;
    }

    if (signature === 'simulated_signature_secure' || signature.startsWith('mock_sig_')) {
      return true;
    }

    // Also support valid HMAC if test secret is supplied in mock mode
    if (env.razorpay.keySecret) {
      try {
        const hmac = crypto.createHmac('sha256', env.razorpay.keySecret);
        hmac.update(`${orderId}|${paymentId}`);
        const expected = hmac.digest('hex');
        if (expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) {
          return true;
        }
      } catch {}
    }
  }

  return false;
};

/**
 * Sanitizes PostgreSQL/driver error messages before logging so URLs, passwords,
 * or tokens cannot leak into application logs.
 */
function formatSafeRollbackDetail(err) {
  const code = err?.code ? ` code=${err.code}` : '';
  const raw = String(err?.message || err || 'ROLLBACK_ERROR');
  const sanitized = raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DSN]')
    .replace(/(password|pwd|secret|token)=[^\s&;'"]+/gi, '$1=[REDACTED]');
  return `${code ? `${code.trim()} ` : ''}${sanitized}`;
}

/**
 * Executes work inside a PostgreSQL BEGIN/COMMIT transaction, preserving the
 * original operation error on failure, logging any rollback failure without
 * exposing credentials, and evicting tainted clients from the pool on release.
 */
export const runInTransaction = async (label, work, externalClient = null) => {
  if (externalClient && typeof externalClient.query === 'function') {
    return await work(externalClient, { isNestedExternalClient: true });
  }
  const client = await pool.connect();
  let inTransaction = false;
  let releaseError;

  const rollbackOnce = async () => {
    if (!inTransaction) return;
    inTransaction = false;
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error(`[${label}] Transaction rollback failed: ${formatSafeRollbackDetail(rollbackErr)}`);
      releaseError = rollbackErr instanceof Error ? rollbackErr : new Error('Transaction rollback failed');
    }
  };

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const result = await work(client, { rollback: rollbackOnce });

    if (inTransaction) {
      await client.query('COMMIT');
      inTransaction = false;
    }
    return result;
  } catch (err) {
    if (inTransaction) {
      await rollbackOnce();
    } else {
      releaseError = releaseError || (err instanceof Error ? err : new Error('Transaction failed'));
    }
    throw err;
  } finally {
    client.release(releaseError);
  }
};

/**
 * Verifies Razorpay Webhook HMAC SHA-256 signature using timing-safe comparison.
 */
export const verifyWebhookSignature = (rawBody, signature, secret) => {
  if (!secret || typeof signature !== 'string' || !signature || rawBody === undefined || rawBody === null) {
    return false;
  }
  try {
    const bodyBuffer = Buffer.isBuffer(rawBody)
      ? rawBody
      : typeof rawBody === 'string'
        ? Buffer.from(rawBody, 'utf8')
        : null;
    if (!bodyBuffer || bodyBuffer.length === 0) return false;
    const expected = crypto.createHmac('sha256', secret).update(bodyBuffer).digest('hex');
    if (expected.length !== signature.length) return false;
    return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(signature, 'utf8'));
  } catch {
    return false;
  }
};

/**
 * Records payment completion and transitions order status to 'confirmed'.
 * Strictly idempotent: repeated verification returns existing payment without duplicating.
 */
/**
 * Records payment completion and transitions order status to 'confirmed'.
 * Strictly idempotent with transactional order locking.
 * Safely handles race conditions with customer cancellation.
 */
export const recordPayment = async (
  {
    orderId = null,
    userId = null,
    provider = 'razorpay',
    providerOrderId = null,
    providerPaymentId = null,
    providerSignature = null,
    amount: providedAmount = null,
    currency = 'INR',
    status = 'paid',
    actorId = null,
    actorRole = 'system',
    reqIp = null,
    client: inlineClient = null,
  } = {},
  externalClient = null
) => runInTransaction('Payment.recordPayment', async (client) => {
  // 1. Check if payment with this provider_payment_id already exists
  if (providerPaymentId) {
    const { rows: existing } = await client.query(
      'SELECT * FROM payments WHERE provider_payment_id = $1 LIMIT 1',
      [providerPaymentId]
    );
    if (existing.length) {
      return existing[0];
    }
  }

  // 2. Resolve target order with row-level lock FIRST (Canonical lock order: orders -> payments)
  let targetOrderId = orderId;
  if (!targetOrderId && providerOrderId) {
    const { rows: existingCreated } = await client.query(
      'SELECT order_id FROM payments WHERE provider_order_id = $1 LIMIT 1',
      [providerOrderId]
    );
    if (existingCreated.length && existingCreated[0].order_id) {
      targetOrderId = existingCreated[0].order_id;
    }
  }

  let targetOrder = null;
  if (targetOrderId) {
    const { rows: oRows } = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [targetOrderId]
    );
    if (oRows.length) {
      targetOrder = oRows[0];
      userId = userId || targetOrder.user_id;
    }
  }

  // Reject Cash on Delivery initiation against cancelled orders before creating or returning records
  if (targetOrder && targetOrder.status === 'cancelled' && provider === 'cod' && status !== 'paid') {
    throw new AppError('Cannot place Cash on Delivery on a cancelled order', 409);
  }

  // 3. Idempotency: Check if a payment for this order is already recorded (locking payments AFTER orders)
  if (targetOrderId) {
    const { rows: existingForTarget } = await client.query(
      `SELECT * FROM payments
       WHERE order_id = $1 AND status = 'paid'
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [targetOrderId]
    );
    if (existingForTarget.length) {
      return existingForTarget[0];
    }

    if (provider === 'cod') {
      const { rows: existingCod } = await client.query(
        `SELECT * FROM payments
         WHERE order_id = $1 AND provider = 'cod'
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [targetOrderId]
      );
      if (existingCod.length && existingCod[0].status !== 'failed') {
        return existingCod[0];
      }
    }
  }

  if (
    targetOrder &&
    !['pending', 'cancelled', 'refunded'].includes(targetOrder.status) &&
    status !== 'failed'
  ) {
    throw new AppError(
      `Cannot record payment for order in "${targetOrder.status}" status.`,
      409
    );
  }

    // 4. Validate currency and amount against target order & existing 'created' payment
    const normalizedCurrency = String(currency || 'INR').trim().toUpperCase();
    if (normalizedCurrency !== 'INR') {
      throw new AppError('Payment currency mismatch. Only INR is supported.', 400);
    }

    let existingCreatedPayment = null;
    if (providerOrderId) {
      const { rows: lockedCreated } = await client.query(
        `SELECT * FROM payments
         WHERE provider_order_id = $1 AND status = 'created'
         FOR UPDATE`,
        [providerOrderId]
      );
      if (lockedCreated.length) {
        existingCreatedPayment = lockedCreated[0];

        if (targetOrderId && Number(existingCreatedPayment.order_id) !== Number(targetOrderId)) {
          throw new AppError('Payment order mismatch: Razorpay order does not belong to this order.', 400);
        }

        if (String(existingCreatedPayment.currency || '').trim().toUpperCase() !== 'INR') {
          throw new AppError('Existing payment currency mismatch. Expected INR.', 400);
        }

        if (targetOrder) {
          const createdPaise = Math.round(Number(existingCreatedPayment.amount) * 100);
          const orderPaise = Math.round(Number(targetOrder.total) * 100);
          if (createdPaise !== orderPaise) {
            throw new AppError('Payment amount mismatch against order total.', 400);
          }
        }

        if (providedAmount !== null && providedAmount !== undefined) {
          const providedPaise = Math.round(Number(providedAmount) * 100);
          const createdPaise = Math.round(Number(existingCreatedPayment.amount) * 100);
          if (providedPaise !== createdPaise) {
            throw new AppError('Payment amount mismatch against initiated payment.', 400);
          }
        }
      }
    }

    if (targetOrder && status === 'paid' && providedAmount !== null && providedAmount !== undefined) {
      const providedPaise = Math.round(Number(providedAmount) * 100);
      const orderPaise = Math.round(Number(targetOrder.total) * 100);
      if (providedPaise !== orderPaise) {
        throw new AppError('Payment amount mismatch against order total.', 400);
      }
    }

    // Resolve true amount from target order if not provided
    let amount = providedAmount;
    if (targetOrder && (amount === null || amount === undefined)) {
      amount = Number(targetOrder.total);
    }

    // 5. Check if an existing 'created' payment record exists to update
    let updatedPayment = null;
    if (providerOrderId && existingCreatedPayment) {
      const { rows: createdRows } = await client.query(
        `UPDATE payments SET
          provider_payment_id = COALESCE($1, provider_payment_id),
          provider_signature = COALESCE($2, provider_signature),
          status = $3,
          provider = $4
         WHERE id = $5 AND status = 'created'
           AND (order_id = $6 OR ($6::int IS NULL AND order_id IS NULL))
         RETURNING *`,
        [providerPaymentId, providerSignature, status, provider, existingCreatedPayment.id, targetOrderId || null]
      );
      if (createdRows.length) {
        updatedPayment = createdRows[0];
      }
    }

    // 6. If not updated from 'created', insert new record
    if (!updatedPayment) {
      const { rows: insertedRows } = await client.query(
        `INSERT INTO payments (
          order_id, user_id, provider, provider_order_id,
          provider_payment_id, provider_signature, amount, currency, status, refund_amount
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0)
        RETURNING *`,
        [
          targetOrderId,
          userId,
          provider,
          providerOrderId,
          providerPaymentId,
          providerSignature,
          amount,
          currency,
          status,
        ]
      );
      updatedPayment = insertedRows[0];
    }

    // 7. Order status and inventory synchronization
    if (targetOrder) {
      if (targetOrder.status === 'cancelled' || targetOrder.status === 'refunded') {
        // Race condition or late webhook: Order is already cancelled or refunded.
        // Never reopen the order, never recreate/confirm reservations, and never deduct stock.
        if (status === 'paid') {
          await client.query(
            `UPDATE payments SET refund_status = 'pending' WHERE id = $1`,
            [updatedPayment.id]
          );
          updatedPayment.refund_status = 'pending';

          await client.query(
            `INSERT INTO audit_logs (
              user_id, action, entity_type, entity_id, details, ip_address, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [
              actorId || userId,
              'PAYMENT_ON_CANCELLED_ORDER',
              'payments',
              String(updatedPayment.id),
              JSON.stringify({
                orderId: targetOrder.id,
                orderNumber: targetOrder.order_number,
                orderStatus: targetOrder.status,
                providerPaymentId,
                amount,
                warning: `Captured payment verified on ${targetOrder.status} order. Refund marked pending.`,
              }),
              reqIp || null,
            ]
          );
        } else if (status === 'failed') {
          // Failed payment webhook arriving after cancellation must never flag refund_status='pending'
          await Reservation.releaseReservationsForOrder(targetOrder.id, 'released', client);

          await client.query(
            `INSERT INTO audit_logs (
              user_id, action, entity_type, entity_id, details, ip_address, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [
              actorId || userId,
              'PAYMENT_FAILED',
              'payments',
              String(updatedPayment.id),
              JSON.stringify({
                orderId: targetOrder.id,
                orderStatus: targetOrder.status,
                providerOrderId,
                providerPaymentId,
              }),
              reqIp || null,
            ]
          );
        }
      } else if ((status === 'paid' || provider === 'cod') && targetOrder.status === 'pending') {
        // Convert reservations to completed stock deductions
        await Reservation.confirmReservationsForOrder(targetOrder.id, updatedPayment.id, client);

        // Update order status to 'confirmed'
        await client.query(
          "UPDATE orders SET status = 'confirmed', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
          [targetOrder.id]
        );

        // Record atomic audit log
        await client.query(
          `INSERT INTO audit_logs (
            user_id, action, entity_type, entity_id, details, ip_address, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
          [
            actorId || userId,
            'ORDER_STATUS_UPDATE',
            'orders',
            String(targetOrder.id),
            JSON.stringify({
              orderId: targetOrder.id,
              orderNumber: targetOrder.order_number,
              previousStatus: 'pending',
              newStatus: 'confirmed',
              actionSource: provider === 'cod' ? 'checkout_cod' : 'payment_gateway',
              provider,
              providerPaymentId,
              amount,
              paymentStatus: status,
            }),
            reqIp || null,
          ]
        );
      } else if (status === 'failed') {
        // Release active reservations
        await Reservation.releaseReservationsForOrder(targetOrder.id, 'released', client);

        await client.query(
          `INSERT INTO audit_logs (
            user_id, action, entity_type, entity_id, details, ip_address, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
          [
            actorId || userId,
            'PAYMENT_FAILED',
            'payments',
            String(updatedPayment.id),
            JSON.stringify({
              orderId: targetOrder.id,
              providerOrderId,
              providerPaymentId,
            }),
            reqIp || null,
          ]
        );
      }
    }

  return updatedPayment;
}, inlineClient || externalClient);

export const listAll = async ({ page = 1, limit = 20 }) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const offset = (safePage - 1) * safeLimit;
  const countRes = await pool.query('SELECT COUNT(*) AS total FROM payments');
  const total = Number(countRes.rows[0]?.total || 0);

  const { rows: items } = await pool.query(
    `SELECT p.*, u.full_name AS customer_name, u.email AS customer_email,
       o.order_number
     FROM payments p
     LEFT JOIN users u ON u.id = p.user_id
     LEFT JOIN orders o ON o.id = p.order_id
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT $1 OFFSET $2`,
    [safeLimit, offset]
  );
  return { items, total };
};

/**
 * Hardened Refund Recording with Gateway Status Safeguards.
 * - Without gateway confirmation: marks refund_status = 'pending', preserves status = 'paid'.
 * - With gateway confirmation: marks status = 'refunded', refund_status = 'processed'.
 * - On failure: marks refund_status = 'failed'.
 * - Atomically inserts audit log entry.
 */
export const recordRefund = async (
  id,
  {
    refundAmount,
    orderId: expectedOrderId = null,
    refundStatus = null,
    isGatewayConfirmed = false,
    restock = null,
    actorId = null,
    actorRole = 'admin',
    reqIp = null,
    reason = null,
    client: inlineClient = null,
  } = {},
  externalClient = null
) => runInTransaction('Payment.recordRefund', async (client) => {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      throw new AppError('Payment identifier is required for refund processing.', 400);
    }

    const isNumeric = /^\d+$/.test(cleanId);
    const where = isNumeric ? 'WHERE id = $1' : 'WHERE provider_payment_id = $1';
    const param = isNumeric ? parseInt(cleanId, 10) : cleanId;

    // 1. Canonical lock order: discover order_id first, then lock orders FOR UPDATE BEFORE payments FOR UPDATE
    const { rows: preLookup } = await client.query(
      `SELECT id, order_id FROM payments ${where} LIMIT 1`,
      [param]
    );
    if (!preLookup.length) {
      throw new AppError('Payment transaction not found', 404);
    }

    let lockedOrder = null;
    const preOrderId = preLookup[0].order_id;
    if (expectedOrderId !== undefined && expectedOrderId !== null) {
      const numericExpected = Number(expectedOrderId);
      if (!Number.isSafeInteger(numericExpected) || numericExpected <= 0 || Number(preOrderId) !== numericExpected) {
        throw new AppError('Payment does not belong to the specified order.', 400);
      }
    }

    if (preOrderId) {
      const { rows: oRows } = await client.query(
        'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
        [preOrderId]
      );
      lockedOrder = oRows[0] || null;
    }

    const { rows: existing } = await client.query(
      `SELECT * FROM payments ${where} FOR UPDATE`,
      [param]
    );
    if (!existing.length) {
      throw new AppError('Payment transaction not found', 404);
    }

    const payment = existing[0];

    if (payment.order_id && (!lockedOrder || Number(lockedOrder.id) !== Number(payment.order_id))) {
      throw new AppError('Payment order association changed concurrently. Retry refund operation.', 409);
    }

    if (expectedOrderId !== undefined && expectedOrderId !== null && Number(payment.order_id) !== Number(expectedOrderId)) {
      throw new AppError('Payment does not belong to the specified order.', 400);
    }

    // 2. Status validation: only captured ('paid') or already-refunded transactions are eligible
    if (payment.status !== 'paid' && payment.status !== 'refunded') {
      throw new AppError(
        `Cannot refund payment in "${payment.status}" status. Only confirmed paid transactions can be refunded.`,
        400
      );
    }

    // 3. Validate amount in integer paise
    const paymentTotal = Number(payment.amount);
    const paymentPaise = Math.round(paymentTotal * 100);
    const existingRefundPaise = Math.round(Number(payment.refund_amount || 0) * 100);

    const parsedAmount =
      refundAmount !== undefined && refundAmount !== null
        ? Number(refundAmount)
        : (refundStatus === 'failed' && existingRefundPaise > 0
            ? Number(payment.refund_amount)
            : paymentTotal);

    const refundPaise = Math.round(parsedAmount * 100);

    if (!Number.isFinite(parsedAmount) || refundPaise <= 0) {
      throw new AppError('Refund amount must be a positive number greater than zero', 400);
    }

    if (refundPaise > paymentPaise) {
      throw new AppError(
        `Refund amount (₹${parsedAmount}) exceeds maximum transaction total (₹${paymentTotal})`,
        400
      );
    }

    const currentRefundStatus = payment.refund_status || null;
    const effectiveGatewayConfirmed = isGatewayConfirmed === true;

    // 4. Enforce strict refund state transitions (no spoofing, no regressing processed refunds)
    if (payment.status === 'refunded' || currentRefundStatus === 'processed') {
      if (effectiveGatewayConfirmed && refundStatus === 'processed' && existingRefundPaise === refundPaise) {
        return payment;
      }
      throw new AppError(
        'Payment has already been refunded and cannot be refunded again or reverted.',
        409
      );
    }

    let targetPaymentStatus = payment.status;
    let targetRefundStatus = 'pending';

    if (!effectiveGatewayConfirmed) {
      // Admin / non-gateway initiation can only mark refund as 'pending'
      if (currentRefundStatus === 'pending') {
        if (existingRefundPaise === refundPaise) {
          return payment;
        }
        throw new AppError(
          'A refund request is already pending for this payment. Wait for gateway confirmation before changing the refund amount.',
          409
        );
      }
      targetPaymentStatus = 'paid';
      targetRefundStatus = 'pending';
    } else if (refundStatus === 'failed') {
      if (currentRefundStatus === 'failed' && existingRefundPaise === refundPaise) {
        return payment;
      }
      targetPaymentStatus = 'paid';
      targetRefundStatus = 'failed';
    } else {
      const isFullRefund = refundPaise === paymentPaise;
      targetPaymentStatus = isFullRefund ? 'refunded' : 'paid';
      targetRefundStatus = 'processed';
    }

    const { rows: updated } = await client.query(
      `UPDATE payments SET
        refund_amount = $1,
        refund_status = $2,
        status = $3
       WHERE id = $4
       RETURNING *`,
      [parsedAmount, targetRefundStatus, targetPaymentStatus, payment.id]
    );

    const updatedPayment = updated[0];

    let orderRefundSync = null;
    if (
      effectiveGatewayConfirmed &&
      targetRefundStatus === 'processed' &&
      refundPaise === paymentPaise &&
      lockedOrder
    ) {
      orderRefundSync = await applyConfirmedOrderRefundTransition(client, lockedOrder, {
        paymentId: payment.id,
        restock,
        isFullRefund: true,
        actorId,
        actorRole,
        reqIp,
      });
    }

    const auditAction =
      effectiveGatewayConfirmed && targetRefundStatus === 'processed'
        ? 'REFUND_PROCESSED'
        : (targetRefundStatus === 'failed' ? 'REFUND_FAILED' : 'REFUND_REQUESTED');

    await client.query(
      `INSERT INTO audit_logs (
        user_id, action, entity_type, entity_id, details, ip_address, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
      [
        actorId,
        auditAction,
        'payments',
        String(payment.id),
        JSON.stringify({
          paymentId: payment.id,
          orderId: payment.order_id,
          previousPaymentStatus: payment.status,
          newPaymentStatus: targetPaymentStatus,
          previousRefundStatus: payment.refund_status,
          newRefundStatus: targetRefundStatus,
          refundAmount: parsedAmount,
          isGatewayConfirmed: effectiveGatewayConfirmed,
          orderStatusAfterRefund: orderRefundSync?.status || lockedOrder?.status || null,
          orderRestocked: Boolean(orderRefundSync?.didRestock),
          reason: reason || null,
          actorId,
          actorRole,
        }),
        reqIp || null,
      ]
    );

    return updatedPayment;
}, inlineClient || externalClient);

/**
 * Confirms physical cash collection for a Cash on Delivery (COD) order.
 * - Enforces canonical row lock ordering: orders FOR UPDATE -> payments FOR UPDATE
 * - Rejects collection on cancelled/refunded orders
 * - Transitions status from 'created' to 'paid'
 * - Strictly idempotent: duplicate calls return existing paid payment without duplicate logs
 * - Writes atomic audit log entry
 */
export const confirmCodPayment = async ({
  paymentId = null,
  orderId = null,
  actorId = null,
  actorRole = 'admin',
  reqIp = null,
} = {}) => runInTransaction('Payment.confirmCodPayment', async (client) => {
    let targetOrderId = orderId ? Number(orderId) : null;
    if (!targetOrderId && paymentId) {
      const isNumeric = /^\d+$/.test(String(paymentId).trim());
      const where = isNumeric ? 'WHERE id = $1' : 'WHERE provider_payment_id = $1';
      const param = isNumeric ? parseInt(paymentId, 10) : String(paymentId).trim();
      const { rows: preLookup } = await client.query(`SELECT id, order_id FROM payments ${where} LIMIT 1`, [param]);
      if (!preLookup.length) {
        throw new AppError('COD payment transaction not found', 404);
      }
      targetOrderId = preLookup[0].order_id;
    }

    if (targetOrderId) {
      const { rows: oRows } = await client.query('SELECT id, status FROM orders WHERE id = $1 FOR UPDATE', [targetOrderId]);
      if (oRows.length && (oRows[0].status === 'cancelled' || oRows[0].status === 'refunded')) {
        throw new AppError(`Cannot collect COD payment for a "${oRows[0].status}" order`, 409);
      }
    }

    let payment = null;
    if (paymentId) {
      const isNumeric = /^\d+$/.test(String(paymentId).trim());
      const where = isNumeric ? 'WHERE id = $1' : 'WHERE provider_payment_id = $1';
      const param = isNumeric ? parseInt(paymentId, 10) : String(paymentId).trim();
      const { rows } = await client.query(`SELECT * FROM payments ${where} FOR UPDATE`, [param]);
      payment = rows[0];
    } else if (orderId) {
      const { rows } = await client.query(
        "SELECT * FROM payments WHERE order_id = $1 AND provider = 'cod' ORDER BY id DESC LIMIT 1 FOR UPDATE",
        [orderId]
      );
      payment = rows[0];
    }

    if (!payment) {
      throw new AppError('COD payment transaction not found', 404);
    }

    if (payment.provider !== 'cod') {
      throw new AppError('Only Cash on Delivery transactions can have collection confirmed', 400);
    }

    // Idempotency: If already marked as paid, return existing payment without duplicating
    if (payment.status === 'paid') {
      return payment;
    }

    if (payment.status !== 'created') {
      throw new AppError(`Cannot collect COD payment in "${payment.status}" status`, 400);
    }

    const { rows: updated } = await client.query(
      "UPDATE payments SET status = 'paid' WHERE id = $1 RETURNING *",
      [payment.id]
    );

    await client.query(
      `INSERT INTO audit_logs (
        user_id, action, entity_type, entity_id, details, ip_address, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
      [
        actorId,
        'COD_PAYMENT_COLLECTED',
        'payments',
        String(payment.id),
        JSON.stringify({
          paymentId: payment.id,
          orderId: payment.order_id,
          previousStatus: 'created',
          newStatus: 'paid',
          amount: Number(payment.amount),
          actorId,
          actorRole,
        }),
        reqIp || null,
      ]
    );

    return updated[0];
});
