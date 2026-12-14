import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import {
  buildOtpVerificationEmail,
  buildOrderConfirmationEmail,
  buildOrderShippedEmail,
} from './emailTemplates.js';

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const MAX_SEND_RETRIES = 2;

let emailTableInitialized = false;
let testTransportOverride = null;

export function setEmailTransportOverride(fn) {
  if (env.isProd) return;
  testTransportOverride = typeof fn === 'function' ? fn : null;
}

export async function ensureEmailLogsTable() {
  if (emailTableInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_logs (
      id SERIAL PRIMARY KEY,
      idempotency_key VARCHAR(255) UNIQUE,
      email_type VARCHAR(60) NOT NULL,
      recipient_email VARCHAR(255) NOT NULL,
      subject VARCHAR(255) NOT NULL,
      order_id INTEGER,
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      provider_message_id VARCHAR(255),
      error_message TEXT,
      sent_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  emailTableInitialized = true;
}

function isTransientHttpStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

async function callBrevoApi(payload) {
  if (testTransportOverride) {
    return testTransportOverride(payload);
  }

  const res = await fetch(BREVO_ENDPOINT, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': env.brevo.apiKey,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `Brevo API error (${res.status})`);
    err.statusCode = res.status;
    err.transient = isTransientHttpStatus(res.status);
    throw err;
  }
  return { messageId: data.messageId || null };
}

export async function sendTransactionalEmail({
  toEmail,
  toName,
  subject,
  htmlContent,
  textContent,
  emailType,
  orderId = null,
  idempotencyKey = null,
}) {
  await ensureEmailLogsTable();

  const cleanEmail = (toEmail || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { ok: false, error: 'Missing recipient email' };
  }

  // Idempotency check: never send duplicate transactional notifications
  if (idempotencyKey) {
    const { rows: existing } = await pool.query(
      `SELECT id, status, provider_message_id FROM email_logs WHERE idempotency_key = $1 LIMIT 1`,
      [idempotencyKey]
    );
    if (existing.length && (existing[0].status === 'sent' || existing[0].status === 'sandbox')) {
      return {
        ok: true,
        duplicate: true,
        status: existing[0].status,
        messageId: existing[0].provider_message_id,
      };
    }
  }

  // Insert or reuse pending log record
  let logId;
  if (idempotencyKey) {
    const { rows: logRows } = await pool.query(
      `INSERT INTO email_logs (idempotency_key, email_type, recipient_email, subject, order_id, status, attempts)
       VALUES ($1, $2, $3, $4, $5, 'pending', 0)
       ON CONFLICT (idempotency_key) DO UPDATE SET
         updated_at = CURRENT_TIMESTAMP
       RETURNING id`,
      [idempotencyKey, emailType, cleanEmail, subject, orderId]
    );
    logId = logRows[0].id;
  } else {
    const { rows: logRows } = await pool.query(
      `INSERT INTO email_logs (email_type, recipient_email, subject, order_id, status, attempts)
       VALUES ($1, $2, $3, $4, 'pending', 0)
       RETURNING id`,
      [emailType, cleanEmail, subject, orderId]
    );
    logId = logRows[0].id;
  }

  // Sandbox mode in development (or when no Brevo key is configured in non-prod)
  if (!testTransportOverride && env.brevo.sandboxMode) {
    await pool.query(
      `UPDATE email_logs SET
         status = 'sandbox',
         attempts = attempts + 1,
         provider_message_id = $1,
         error_message = NULL,
         sent_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [`sandbox_${Date.now()}`, logId]
    );
    return { ok: true, sandbox: true, status: 'sandbox' };
  }

  if (!testTransportOverride && !env.brevo.apiKey) {
    const msg = 'BREVO_API_KEY is not configured';
    await pool.query(
      `UPDATE email_logs SET
         status = 'failed',
         attempts = attempts + 1,
         error_message = $1,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [msg, logId]
    );
    return { ok: false, error: msg };
  }

  const brevoPayload = {
    sender: {
      name: env.brevo.senderName,
      email: env.brevo.senderEmail,
    },
    to: [{ email: cleanEmail, name: toName || cleanEmail }],
    subject,
    htmlContent,
    textContent,
  };

  let lastError = null;
  for (let attempt = 1; attempt <= MAX_SEND_RETRIES + 1; attempt++) {
    try {
      const result = await callBrevoApi(brevoPayload);
      await pool.query(
        `UPDATE email_logs SET
           status = 'sent',
           attempts = attempts + 1,
           provider_message_id = $1,
           error_message = NULL,
           sent_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [result?.messageId || null, logId]
      );
      return { ok: true, status: 'sent', messageId: result?.messageId || null };
    } catch (err) {
      lastError = err;
      await pool.query(
        `UPDATE email_logs SET
           status = 'failed',
           attempts = attempts + 1,
           error_message = $1,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [String(err.message || 'Brevo delivery failed').slice(0, 500), logId]
      );

      const shouldRetry = err.transient !== false && !err.statusCode ? true : Boolean(err.transient);
      if (!shouldRetry || attempt > MAX_SEND_RETRIES) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }

  return { ok: false, status: 'failed', error: lastError?.message || 'Email delivery failed' };
}

export async function sendRegistrationOtpEmail({ email, fullName, otp, expiryMinutes }) {
  const { subject, htmlContent, textContent } = buildOtpVerificationEmail({
    fullName,
    otp,
    expiryMinutes,
  });

  return sendTransactionalEmail({
    toEmail: email,
    toName: fullName,
    subject,
    htmlContent,
    textContent,
    emailType: 'registration_otp',
  });
}

async function fetchOrderEmailContext(orderId) {
  const { rows: orderRows } = await pool.query(
    `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email,
       (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1) AS payment_status
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1
     LIMIT 1`,
    [orderId]
  );
  if (!orderRows.length) return null;
  const order = orderRows[0];

  const { rows: items } = await pool.query(
    `SELECT p.name AS product_name, pv.size, oi.quantity, oi.unit_price,
       (oi.quantity * oi.unit_price) AS line_total
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     LEFT JOIN product_variants pv ON pv.id = oi.variant_id
     WHERE oi.order_id = $1
     ORDER BY oi.id`,
    [orderId]
  );

  let address = null;
  if (order.address_id) {
    const { rows: addrRows } = await pool.query(
      `SELECT full_name, phone, line1, line2, city, state, pincode
       FROM addresses
       WHERE id = $1
       LIMIT 1`,
      [order.address_id]
    );
    address = addrRows[0] || null;
  }

  return { order, items, address };
}

export async function sendOrderConfirmationEmail(orderId) {
  const ctx = await fetchOrderEmailContext(orderId);
  if (!ctx) return { ok: false, error: 'Order not found' };

  const { order, items, address } = ctx;
  if (order.payment_status !== 'paid' || order.status !== 'confirmed') {
    return { ok: false, skipped: true, reason: 'Order payment is not verified as paid' };
  }

  const { subject, htmlContent, textContent } = buildOrderConfirmationEmail({
    customerName: order.customer_name,
    orderNumber: order.order_number,
    items,
    subtotal: order.subtotal,
    discount: order.discount,
    tax: order.tax,
    shipping: order.shipping,
    total: order.total,
    paymentStatus: 'Paid',
    deliveryType: order.delivery_type,
    address,
  });

  return sendTransactionalEmail({
    toEmail: order.customer_email,
    toName: order.customer_name,
    subject,
    htmlContent,
    textContent,
    emailType: 'order_confirmation',
    orderId: order.id,
    idempotencyKey: `order_confirmed_${order.id}`,
  });
}

export async function sendOrderShippedEmail(orderId) {
  const ctx = await fetchOrderEmailContext(orderId);
  if (!ctx) return { ok: false, error: 'Order not found' };

  const { order, items, address } = ctx;
  if (order.status !== 'shipped') {
    return { ok: false, skipped: true, reason: 'Order status is not shipped' };
  }

  const { subject, htmlContent, textContent } = buildOrderShippedEmail({
    customerName: order.customer_name,
    orderNumber: order.order_number,
    items,
    total: order.total,
    trackingNumber: order.tracking_number,
    deliveryType: order.delivery_type,
    address,
  });

  return sendTransactionalEmail({
    toEmail: order.customer_email,
    toName: order.customer_name,
    subject,
    htmlContent,
    textContent,
    emailType: 'order_shipped',
    orderId: order.id,
    idempotencyKey: `order_shipped_${order.id}`,
  });
}
