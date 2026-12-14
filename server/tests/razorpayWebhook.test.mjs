/**
 * Majestic Blazer — Razorpay Webhook & Payment Security Regression Tests
 *
 * Exercises the real Express application (`app`), `express.raw` webhook middleware,
 * `paymentController`, `Payment.verifyWebhookSignature`, `Payment.runInTransaction`,
 * `Payment.recordPayment`, and `errorHandler` using an isolated in-memory pool adapter.
 * Never connects to production `defaultdb`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.DB_HOST || 'localhost';
process.env.DB_USER = process.env.DB_USER || 'test_user';
process.env.DB_NAME = process.env.DB_NAME || 'test_db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_webhook_tests_at_least_32_chars';
process.env.RAZORPAY_ENABLED = 'true';
process.env.RAZORPAY_KEY_ID = 'rzp_test_unit_key';
process.env.RAZORPAY_KEY_SECRET = 'rzp_test_unit_secret_12345';

const { pool } = await import('../src/config/db.js');
const { env } = await import('../src/config/env.js');
const Payment = await import('../src/models/paymentModel.js');
const { default: app } = await import('../src/app.js');

const WEBHOOK_TEST_SECRET = 'whsec_test_secret_never_leaked_98765';

function signRawBody(rawBody, secret = WEBHOOK_TEST_SECRET) {
  return crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex');
}

function signCheckoutPayment(orderId, paymentId, secret = env.razorpay.keySecret) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function makeAuthToken(id, role = 'customer') {
  return jwt.sign({ sub: id, role }, env.jwt.secret, { expiresIn: '1h' });
}

function createPaymentMockDb() {
  const state = {
    seq: { payments: 100, audit_logs: 500 },
    users: [
      { id: 2, full_name: 'Owner Customer A', email: 'a@test.local', role: 'customer', is_active: true },
      { id: 3, full_name: 'Other Customer B', email: 'b@test.local', role: 'customer', is_active: true },
    ],
    orders: [
      {
        id: 701,
        order_number: 'MB-ORD-WH-701',
        user_id: 2,
        total: '14999.00',
        status: 'pending',
        updated_at: '2026-12-14T00:00:00Z',
      },
      {
        id: 702,
        order_number: 'MB-ORD-WH-702',
        user_id: 2,
        total: '12999.00',
        status: 'pending',
        updated_at: '2026-12-14T00:00:00Z',
      },
      {
        id: 703,
        order_number: 'MB-ORD-WH-703',
        user_id: 2,
        total: '12999.00',
        status: 'pending',
        updated_at: '2026-12-14T00:00:00Z',
      },
    ],
    payments: [
      {
        id: 90,
        order_id: 701,
        user_id: 2,
        provider: 'razorpay',
        provider_order_id: 'order_rzp_wh_701',
        provider_payment_id: null,
        provider_signature: null,
        amount: '14999.00',
        currency: 'INR',
        status: 'created',
        refund_amount: '0.00',
        refund_status: null,
      },
      {
        id: 91,
        order_id: 702,
        user_id: 2,
        provider: 'razorpay',
        provider_order_id: 'order_rzp_wh_702',
        provider_payment_id: null,
        provider_signature: null,
        amount: '12999.00',
        currency: 'INR',
        status: 'created',
        refund_amount: '0.00',
        refund_status: null,
      },
      {
        id: 92,
        order_id: 703,
        user_id: 2,
        provider: 'razorpay',
        provider_order_id: 'order_rzp_wh_703',
        provider_payment_id: null,
        provider_signature: null,
        amount: '12999.00',
        currency: 'INR',
        status: 'created',
        refund_amount: '0.00',
        refund_status: null,
      },
    ],
    product_variants: [
      { id: 1, product_id: 1, sku: 'WH-SKU-40R', size: '40R', stock_quantity: 5 },
    ],
    inventory_reservations: [
      { id: 801, order_id: 701, product_id: 1, variant_id: 1, quantity: 1, status: 'active', expires_at: new Date(Date.now() + 900000).toISOString(), payment_id: null },
      { id: 802, order_id: 702, product_id: 1, variant_id: 1, quantity: 1, status: 'active', expires_at: new Date(Date.now() + 900000).toISOString(), payment_id: null },
      { id: 803, order_id: 703, product_id: 1, variant_id: 1, quantity: 1, status: 'active', expires_at: new Date(Date.now() + 900000).toISOString(), payment_id: null },
    ],
    audit_logs: [],
    queryCount: 0,
    mutationCount: 0,
    forceDbError: false,
    forceRollbackError: false,
    forceAdvisoryLockBusy: false,
    checkedOut: 0,
    releasedHealthy: 0,
    releasedEvicted: 0,
    openTxOnHealthyRelease: 0,
  };

  function connectClient() {
    state.checkedOut += 1;
    let inTx = false;
    let snapshot = null;
    let released = false;

    const clientQuery = async (sqlText, params = []) => {
      state.queryCount += 1;
      const sql = sqlText.replace(/\s+/g, ' ').trim();

      if (sql === 'ROLLBACK') {
        if (state.forceRollbackError) {
          const rollbackErr = new Error(
            'rollback failed on socket postgres://avnadmin:SuperSecret123@pg.internal:11497/defaultdb?password=leak'
          );
          rollbackErr.code = 'ECONNRESET';
          throw rollbackErr;
        }
        if (snapshot) {
          const keep = {
            queryCount: state.queryCount,
            mutationCount: state.mutationCount,
            forceDbError: state.forceDbError,
            forceRollbackError: state.forceRollbackError,
            forceAdvisoryLockBusy: state.forceAdvisoryLockBusy,
            checkedOut: state.checkedOut,
            releasedHealthy: state.releasedHealthy,
            releasedEvicted: state.releasedEvicted,
            openTxOnHealthyRelease: state.openTxOnHealthyRelease,
          };
          Object.assign(state, snapshot, keep);
          snapshot = null;
        }
        inTx = false;
        return { rows: [], rowCount: 0 };
      }

      if (state.forceDbError && sql !== 'BEGIN') {
        throw new Error('simulated_pg_connection_error: secret_dsn=postgres://user:pass@db/defaultdb');
      }

      if (sql === 'BEGIN') {
        snapshot = structuredClone({
          seq: state.seq,
          orders: state.orders,
          payments: state.payments,
          product_variants: state.product_variants,
          inventory_reservations: state.inventory_reservations,
          audit_logs: state.audit_logs,
        });
        inTx = true;
        return { rows: [], rowCount: 0 };
      }
      if (sql === 'COMMIT') {
        snapshot = null;
        inTx = false;
        return { rows: [], rowCount: 0 };
      }

      return runQuery(sql, params);
    };

    const release = (err) => {
      if (released) {
        throw new Error('Release called on already released client');
      }
      released = true;
      state.checkedOut -= 1;
      if (err) {
        state.releasedEvicted += 1;
      } else {
        if (inTx) {
          state.openTxOnHealthyRelease += 1;
        }
        state.releasedHealthy += 1;
      }
    };

    return { query: clientQuery, release };
  }

  function runQuery(sqlText, params = []) {
    const sql = sqlText.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('SELECT id, role, is_active FROM users WHERE id = $1')) {
      const u = state.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ id: u.id, role: u.role, is_active: u.is_active }] : [], rowCount: u ? 1 : 0 };
    }

    if (sql.startsWith('SELECT user_id, status FROM orders WHERE id = $1')) {
      const o = state.orders.find((x) => x.id === Number(params[0]));
      return { rows: o ? [{ user_id: o.user_id, status: o.status }] : [], rowCount: o ? 1 : 0 };
    }

    if (sql.startsWith('SELECT pg_try_advisory_xact_lock')) {
      return { rows: [{ acquired: !state.forceAdvisoryLockBusy }], rowCount: 1 };
    }

    if (sql.includes("FROM audit_logs WHERE action = 'WEBHOOK_EVENT_PROCESSED' AND entity_id = $1")) {
      const hit = state.audit_logs.find((a) => a.action === 'WEBHOOK_EVENT_PROCESSED' && a.entity_id === String(params[0]));
      return { rows: hit ? [{ id: hit.id }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('SELECT * FROM payments WHERE provider_payment_id = $1')) {
      const p = state.payments.find((x) => x.provider_payment_id === params[0]);
      return { rows: p ? [structuredClone(p)] : [], rowCount: p ? 1 : 0 };
    }

    if (sql.startsWith('SELECT order_id FROM payments WHERE provider_order_id = $1')) {
      const p = state.payments.find((x) => x.provider_order_id === params[0]);
      return { rows: p ? [{ order_id: p.order_id }] : [], rowCount: p ? 1 : 0 };
    }

    if (sql.startsWith('SELECT * FROM orders WHERE id = $1 FOR UPDATE')) {
      const o = state.orders.find((x) => x.id === Number(params[0]));
      return { rows: o ? [structuredClone(o)] : [], rowCount: o ? 1 : 0 };
    }

    if (sql.includes("FROM payments WHERE order_id = $1 AND status = 'paid'")) {
      const p = state.payments.find((x) => x.order_id === Number(params[0]) && x.status === 'paid');
      return { rows: p ? [structuredClone(p)] : [], rowCount: p ? 1 : 0 };
    }

    if (sql.includes("FROM payments WHERE provider_order_id = $1 AND status = 'created'")) {
      const p = state.payments.find((x) => x.provider_order_id === params[0] && x.status === 'created');
      return { rows: p ? [structuredClone(p)] : [], rowCount: p ? 1 : 0 };
    }

    if (sql.startsWith('UPDATE payments SET provider_payment_id =')) {
      state.mutationCount += 1;
      const p = state.payments.find(
        (x) =>
          x.id === Number(params[4]) &&
          x.status === 'created' &&
          (x.order_id === params[5] || (params[5] === null && x.order_id === null))
      );
      if (!p) return { rows: [], rowCount: 0 };
      p.provider_payment_id = params[0] ?? p.provider_payment_id;
      p.provider_signature = params[1] ?? p.provider_signature;
      p.status = params[2];
      p.provider = params[3];
      return { rows: [structuredClone(p)], rowCount: 1 };
    }

    if (sql.startsWith('SELECT * FROM inventory_reservations WHERE order_id = $1 ORDER BY variant_id ASC')) {
      const rows = state.inventory_reservations
        .filter((r) => r.order_id === Number(params[0]))
        .sort((a, b) => a.variant_id - b.variant_id || a.id - b.id)
        .map((r) => structuredClone(r));
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('SELECT id, product_id, sku, size, stock_quantity FROM product_variants WHERE id = $1')) {
      const pv = state.product_variants.find((v) => v.id === Number(params[0]));
      return { rows: pv ? [structuredClone(pv)] : [], rowCount: pv ? 1 : 0 };
    }

    if (sql.startsWith('UPDATE product_variants SET stock_quantity = stock_quantity - $1 WHERE id = $2')) {
      state.mutationCount += 1;
      const qty = Number(params[0]);
      const pv = state.product_variants.find((v) => v.id === Number(params[1]) && v.stock_quantity >= qty);
      if (!pv) return { rows: [], rowCount: 0 };
      pv.stock_quantity -= qty;
      return { rows: [{ id: pv.id, stock_quantity: pv.stock_quantity }], rowCount: 1 };
    }

    if (sql.startsWith("UPDATE inventory_reservations SET status = 'completed'")) {
      state.mutationCount += 1;
      const r = state.inventory_reservations.find(
        (x) => x.id === Number(params[1]) && x.order_id === Number(params[2]) && x.status === 'active'
      );
      if (!r) return { rows: [], rowCount: 0 };
      r.status = 'completed';
      r.payment_id = params[0] ?? r.payment_id;
      return { rows: [{ id: r.id }], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE inventory_reservations SET status = $1')) {
      const rRows = state.inventory_reservations.filter((x) => x.order_id === Number(params[1]) && x.status === 'active');
      for (const r of rRows) {
        state.mutationCount += 1;
        r.status = params[0];
      }
      return { rows: rRows.map((r) => ({ id: r.id, variant_id: r.variant_id, quantity: r.quantity })), rowCount: rRows.length };
    }

    if (sql.startsWith('SELECT * FROM inventory_reservations WHERE order_id = $1 AND status =')) {
      const statusMatch = sql.match(/status = '([^']+)'/);
      const targetStatus = statusMatch ? statusMatch[1] : '';
      const rows = state.inventory_reservations.filter(
        (r) => r.order_id === Number(params[0]) && r.status === targetStatus
      );
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('SELECT id, product_id, variant_id, quantity FROM inventory_reservations')) {
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith('SELECT o.*, u.full_name AS customer_name')) {
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith("UPDATE orders SET status = 'confirmed'")) {
      state.mutationCount += 1;
      const o = state.orders.find((x) => x.id === Number(params[0]));
      if (o) o.status = 'confirmed';
      return { rows: [], rowCount: o ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO audit_logs')) {
      state.mutationCount += 1;
      state.seq.audit_logs += 1;
      state.audit_logs.push({
        id: state.seq.audit_logs,
        user_id: params[0],
        action: params[1],
        entity_type: params[2],
        entity_id: params[3],
        details: params[4],
        ip_address: params[5],
      });
      return { rows: [{ id: state.seq.audit_logs }], rowCount: 1 };
    }

    throw new Error(`Unhandled mock SQL in payment test: ${sql}`);
  }

  return { state, connectClient, runQuery };
}

test('Payment & Webhook Security Regression Suite', async (t) => {
  const mockDb = createPaymentMockDb();
  const originalPoolQuery = pool.query.bind(pool);
  const originalPoolConnect = pool.connect.bind(pool);
  const originalWebhookSecret = env.razorpay.webhookSecret;
  const originalIsProd = env.isProd;
  const originalEnabled = env.razorpay.enabled;
  const originalMockMode = env.razorpay.mockMode;
  const originalConsoleError = console.error;

  pool.query = async (sql, params) => {
    mockDb.state.queryCount += 1;
    return mockDb.runQuery(sql, params);
  };
  pool.connect = async () => mockDb.connectClient();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseApi = `http://127.0.0.1:${port}/api`;
  const webhookUrl = `${baseApi}/payments/webhook`;
  const aliasWebhookUrl = `${baseApi}/payments/razorpay/webhook`;

  t.after(async () => {
    pool.query = originalPoolQuery;
    pool.connect = originalPoolConnect;
    env.razorpay.webhookSecret = originalWebhookSecret;
    env.isProd = originalIsProd;
    env.razorpay.enabled = originalEnabled;
    env.razorpay.mockMode = originalMockMode;
    console.error = originalConsoleError;
    await new Promise((resolve) => server.close(resolve));
  });

  await t.test('1. Missing signature returns HTTP 400 with zero DB mutations or leaks', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = '';
    env.isProd = true;
    const body = JSON.stringify({ event: 'order.paid', id: 'evt_missing_1', payload: {} });

    const res1 = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const json1 = await res1.json();
    assert.equal(res1.status, 400);
    assert.equal(json1.success, false);
    assert.match(json1.message, /Missing x-razorpay-signature/i);

    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    const res2 = await fetch(aliasWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': '   ' },
      body,
    });
    assert.equal(res2.status, 400);
    assert.equal(mockDb.state.mutationCount, 0);
    assert.equal(mockDb.state.checkedOut, 0);
  });

  await t.test('2. Invalid signature returns HTTP 400 with zero DB mutations', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    env.isProd = true;
    const body = JSON.stringify({ event: 'payment.captured', id: 'evt_invalid_2', payload: {} });

    const wrongHex = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': '0'.repeat(64) },
      body,
    });
    assert.equal(wrongHex.status, 400);

    const badLength = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'short' },
      body,
    });
    assert.equal(badLength.status, 400);
    assert.equal(mockDb.state.mutationCount, 0);
    assert.equal(mockDb.state.checkedOut, 0);
  });

  await t.test('3. Missing webhook secret fails safely with logged config error and no leaked secret', async () => {
    const logged = [];
    console.error = (...args) => logged.push(args.map(String).join(' '));
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = '';
    env.isProd = true;

    const body = JSON.stringify({ event: 'order.paid', id: 'evt_no_secret_3', payload: {} });
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signRawBody(body, 'client_secret_value'),
      },
      body,
    });
    const json = await res.json();
    console.error = originalConsoleError;

    assert.equal(res.status, 500);
    assert.equal(json.message, 'Internal server error. Please try again later.');
    assert.ok(logged.some((l) => l.includes('RAZORPAY_WEBHOOK_SECRET is not configured')));
    assert.ok(!logged.some((l) => l.includes('client_secret_value')));
    assert.equal(mockDb.state.mutationCount, 0);
    assert.equal(mockDb.state.checkedOut, 0);
  });

  await t.test('4. Valid signed event verifies exact raw body bytes and updates payment/order', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    env.isProd = false;

    const validRawPayload = `{
      "id": "evt_capture_701",
      "event": "payment.captured",
      "payload": {
        "payment": {
          "entity": {
            "id": "pay_rzp_live_701",
            "order_id": "order_rzp_wh_701",
            "amount": 1499900,
            "currency": "INR",
            "status": "captured"
          }
        }
      }
    }`;

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRawBody(validRawPayload) },
      body: validRawPayload,
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.status, 'ok');
    assert.equal(mockDb.state.payments[0].status, 'paid');
    assert.equal(mockDb.state.payments[0].provider_payment_id, 'pay_rzp_live_701');
    assert.equal(mockDb.state.orders[0].status, 'confirmed');
    assert.equal(mockDb.state.checkedOut, 0);
  });

  await t.test('5. Duplicate event delivery and advisory lock contention remain idempotent and release clients', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    const beforeMutations = mockDb.state.mutationCount;

    const dupBody = JSON.stringify({
      id: 'evt_capture_701',
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_rzp_live_701', order_id: 'order_rzp_wh_701', amount: 1499900 } } },
    });
    const dupRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRawBody(dupBody) },
      body: dupBody,
    });
    const dupJson = await dupRes.json();
    assert.equal(dupRes.status, 200);
    assert.equal(dupJson.duplicate, true);

    mockDb.state.forceAdvisoryLockBusy = true;
    const busyBody = JSON.stringify({ id: 'evt_busy_701', event: 'order.paid', payload: {} });
    const busyRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRawBody(busyBody) },
      body: busyBody,
    });
    const busyJson = await busyRes.json();
    mockDb.state.forceAdvisoryLockBusy = false;

    assert.equal(busyRes.status, 200);
    assert.equal(busyJson.duplicate, true);
    assert.equal(mockDb.state.mutationCount, beforeMutations);
    assert.equal(mockDb.state.checkedOut, 0);
    assert.equal(mockDb.state.openTxOnHealthyRelease, 0);
  });

  await t.test('6. Invalid/malformed event payloads return HTTP 400 cleanly', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    const beforeMutations = mockDb.state.mutationCount;

    for (const badBody of ['{bad-json', 'null', '[]', JSON.stringify({ payload: {} }), JSON.stringify({ event: '  ' })]) {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRawBody(badBody) },
        body: badBody,
      });
      assert.equal(res.status, 400);
    }

    const emptyRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'abc123' },
      body: '',
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(mockDb.state.mutationCount, beforeMutations);
    assert.equal(mockDb.state.checkedOut, 0);
  });

  await t.test('7. Unexpected DB error rolls back cleanly, releases healthy client, and masks error in prod', async () => {
    env.razorpay.enabled = true;
    env.razorpay.webhookSecret = WEBHOOK_TEST_SECRET;
    env.isProd = true;
    mockDb.state.forceDbError = true;
    console.error = () => {};

    const releasedBefore = mockDb.state.releasedHealthy;
    const body = JSON.stringify({
      id: 'evt_db_fail_702',
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_fail_702', order_id: 'order_rzp_wh_702' } } },
    });
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signRawBody(body) },
      body,
    });
    const json = await res.json();
    console.error = originalConsoleError;
    mockDb.state.forceDbError = false;

    assert.equal(res.status, 500);
    assert.equal(json.message, 'Internal server error. Please try again later.');
    assert.ok(!JSON.stringify(json).includes('postgres://'));
    assert.ok(mockDb.state.releasedHealthy > releasedBefore);
    assert.equal(mockDb.state.checkedOut, 0);
    assert.equal(mockDb.state.openTxOnHealthyRelease, 0);
  });

  await t.test('8 & 9. Rollback failure is logged safely without secrets, preserves original error, and evicts tainted connection', async () => {
    const logged = [];
    console.error = (...args) => logged.push(args.map(String).join(' '));
    mockDb.state.forceDbError = true;
    mockDb.state.forceRollbackError = true;
    const evictedBefore = mockDb.state.releasedEvicted;

    await assert.rejects(
      () =>
        Payment.runInTransaction('RollbackFailureTest', async (client) => {
          await client.query('SELECT 1');
        }),
      (err) => {
        // Original operation error MUST be preserved instead of replaced by rollback failure
        assert.match(err.message, /simulated_pg_connection_error/);
        return true;
      }
    );

    console.error = originalConsoleError;
    mockDb.state.forceDbError = false;
    mockDb.state.forceRollbackError = false;

    assert.equal(mockDb.state.releasedEvicted, evictedBefore + 1, 'Broken connection must be evicted via client.release(err)');
    assert.equal(mockDb.state.checkedOut, 0, 'No connection may remain checked out');
    assert.ok(logged.some((line) => line.includes('[RollbackFailureTest] Transaction rollback failed')));
    assert.ok(logged.some((line) => line.includes('[REDACTED_DSN]')), 'DSN must be redacted from logs');
    assert.ok(!logged.some((line) => line.includes('SuperSecret123')), 'Password must never appear in logs');
  });

  await t.test('10. Payment/order ownership consistency rejects cross-customer & cross-order verification cleanly', async () => {
    env.razorpay.enabled = true;
    env.razorpay.mockMode = false;
    env.isProd = false;
    const beforeMutations = mockDb.state.mutationCount;

    // Customer B attempts to verify payment for Customer A's Order #701 -> 403
    const tokenB = makeAuthToken(3, 'customer');
    const payIdCrossUser = 'pay_cross_user_901';
    const crossUserRes = await fetch(`${baseApi}/payments/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB}`,
      },
      body: JSON.stringify({
        orderId: 701,
        razorpayOrderId: 'order_rzp_wh_701',
        razorpayPaymentId: payIdCrossUser,
        razorpaySignature: signCheckoutPayment('order_rzp_wh_701', payIdCrossUser),
      }),
    });
    const crossUserJson = await crossUserRes.json();
    assert.equal(crossUserRes.status, 403);
    assert.match(crossUserJson.message, /permission/i);

    // Customer A attempts to bind Order #702 using Razorpay order belonging to Order #703 -> 400 mismatch
    const tokenA = makeAuthToken(2, 'customer');
    const payIdMismatch = 'pay_mismatch_902';
    const mismatchRes = await fetch(`${baseApi}/payments/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        orderId: 702,
        razorpayOrderId: 'order_rzp_wh_703',
        razorpayPaymentId: payIdMismatch,
        razorpaySignature: signCheckoutPayment('order_rzp_wh_703', payIdMismatch),
      }),
    });
    const mismatchJson = await mismatchRes.json();
    assert.equal(mismatchRes.status, 400);
    assert.match(mismatchJson.message, /Payment order mismatch/i);
    assert.equal(mockDb.state.orders[1].status, 'pending');
    assert.equal(mockDb.state.payments[1].status, 'created');
    assert.equal(mockDb.state.mutationCount, beforeMutations);
    assert.equal(mockDb.state.checkedOut, 0);
    assert.equal(mockDb.state.openTxOnHealthyRelease, 0);
  });
});
