/**
 * Majestic Blazer — Task 5.1 Critical Checkout Security Regression Suite (Isolated Mock DB)
 *
 * Exercises the real Express application (`app`), auth middleware, order validators,
 * Order/Coupon models, and Checkout payload sanitization using an isolated
 * in-memory transactional mock PostgreSQL pool (zero production DB or gateway calls).
 *
 * Covers all 36 required checks across:
 * - Financial integrity (Tests 1-13)
 * - Quantity validation & duplicate consolidation (Tests 14-25)
 * - Address ownership & IDOR prevention (Tests 26-32)
 * - Transaction rollback & error preservation (Tests 33-36)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.DB_HOST || 'localhost';
process.env.DB_USER = process.env.DB_USER || 'test_user';
process.env.DB_NAME = process.env.DB_NAME || 'test_db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_checkout_security_32_chars';
process.env.ALLOW_PAYMENT_MOCK = 'true';

const { pool } = await import('../src/config/db.js');
const { env } = await import('../src/config/env.js');
const { default: app } = await import('../src/app.js');
const OrderModel = await import('../src/models/orderModel.js');

function createTransactionalMockDb() {
  const initialState = {
    seq: {
      orders: 100,
      order_items: 500,
      reservations: 900,
      invoices: 1300,
      coupons: 50,
    },
    users: [
      { id: 1, full_name: 'Atelier Admin', email: 'admin@test.local', phone: '9000000001', role: 'admin', is_active: true },
      { id: 2, full_name: 'Customer Alice', email: 'alice@test.local', phone: '9000000002', role: 'customer', is_active: true },
      { id: 3, full_name: 'Customer Bob', email: 'bob@test.local', phone: '9000000003', role: 'customer', is_active: true },
    ],
    addresses: [
      { id: 10, user_id: 2, line1: '12 Bespoke Row', line2: 'Floor 2', city: 'Coimbatore', state: 'Tamil Nadu', pincode: '641001', is_default: true },
      { id: 20, user_id: 3, line1: '99 Victim Villa', line2: 'Secret Wing', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', is_default: true },
    ],
    products: [
      {
        id: 101,
        category_id: 1,
        name: 'Imperial Midnight Tuxedo',
        slug: 'imperial-midnight-tuxedo',
        color: 'Midnight Blue',
        material: 'Wool Silk',
        sale_price: '12999.00',
        is_purchasable: true,
        is_active: true,
      },
      {
        id: 102,
        category_id: 1,
        name: 'Velvet Evening Blazer',
        slug: 'velvet-evening-blazer',
        color: 'Burgundy',
        material: 'Silk Velvet',
        sale_price: '8499.50',
        is_purchasable: true,
        is_active: true,
      },
      {
        id: 103,
        category_id: 1,
        name: 'Retired Archive Blazer',
        slug: 'retired-archive-blazer',
        color: 'Charcoal',
        material: 'Cashmere',
        sale_price: '15000.00',
        is_purchasable: true,
        is_active: false,
      },
    ],
    product_images: [
      { id: 1, product_id: 101, url: '/assets/products/imperial.webp', is_primary: true, sort_order: 1 },
      { id: 2, product_id: 102, url: '/assets/products/velvet.webp', is_primary: true, sort_order: 1 },
    ],
    product_variants: [
      { id: 201, product_id: 101, sku: 'MB-IMT-40R', size: '40R', stock_quantity: 20 },
      { id: 202, product_id: 102, sku: 'MB-VEB-42R', size: '42R', stock_quantity: 4 },
      { id: 203, product_id: 103, sku: 'MB-RAB-40R', size: '40R', stock_quantity: 10 },
    ],
    coupons: [
      {
        id: 1,
        code: 'SAVE10',
        discount_type: 'percentage',
        discount_value: '10.00',
        min_order_value: '5000.00',
        max_discount: '2000.00',
        valid_from: new Date(Date.now() - 86400_000).toISOString(),
        valid_to: new Date(Date.now() + 86400_000).toISOString(),
        usage_limit: 5,
        times_used: 0,
        is_active: true,
      },
      {
        id: 2,
        code: 'EXPIRED50',
        discount_type: 'percentage',
        discount_value: '50.00',
        min_order_value: '0.00',
        max_discount: null,
        valid_from: new Date(Date.now() - 172800_000).toISOString(),
        valid_to: new Date(Date.now() - 3600_000).toISOString(),
        usage_limit: 10,
        times_used: 0,
        is_active: true,
      },
      {
        id: 3,
        code: 'ONEUSE',
        discount_type: 'fixed',
        discount_value: '500.00',
        min_order_value: '1000.00',
        max_discount: null,
        valid_from: null,
        valid_to: null,
        usage_limit: 1,
        times_used: 0,
        is_active: true,
      },
      {
        id: 4,
        code: 'INACTIVE20',
        discount_type: 'fixed',
        discount_value: '500.00',
        min_order_value: '0.00',
        max_discount: null,
        valid_from: null,
        valid_to: null,
        usage_limit: null,
        times_used: 0,
        is_active: false,
      },
    ],
    store_settings: [
      { key: 'tax_percentage', value: '0' },
      { key: 'shipping_fee', value: '0' },
    ],
    settings: [
      { key: 'tax_percentage', value: '0' },
      { key: 'shipping_fee', value: '0' },
    ],
    orders: [],
    order_items: [],
    inventory_reservations: [],
    invoices: [],
    payments: [],
  };

  let state = structuredClone(initialState);
  let activeSnapshot = null;
  let globalLockChain = Promise.resolve();
  const rowLocks = new Map();
  let hooks = {
    failOnOrderItemInsert: false,
    failOnReservationInsert: false,
    failNextRollback: false,
    releasedErrors: [],
  };

  function reset() {
    state = structuredClone(initialState);
    activeSnapshot = null;
    rowLocks.clear();
    hooks = {
      failOnOrderItemInsert: false,
      failOnReservationInsert: false,
      failNextRollback: false,
      releasedErrors: [],
    };
  }

  async function acquireRowLock(lockKey, heldSet) {
    if (heldSet.has(lockKey)) return;
    while (rowLocks.has(lockKey)) {
      await rowLocks.get(lockKey);
    }
    let releaseFn;
    const lockPromise = new Promise((resolve) => {
      releaseFn = resolve;
    });
    rowLocks.set(lockKey, Object.assign(lockPromise, { releaseFn }));
    heldSet.add(lockKey);
  }

  function releaseAllLocks(heldSet) {
    for (const key of heldSet) {
      const entry = rowLocks.get(key);
      if (entry) {
        rowLocks.delete(key);
        entry.releaseFn();
      }
    }
    heldSet.clear();
  }

  let txMutexChain = Promise.resolve();
  async function acquireTxMutex() {
    let release;
    const prev = txMutexChain;
    txMutexChain = new Promise((resolve) => {
      release = resolve;
    });
    await prev;
    return release;
  }

  async function executeQuery(sqlText, params = [], txCtx = null) {
    const sql = sqlText.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN') {
      if (txCtx) {
        txCtx.releaseTx = await acquireTxMutex();
      }
      activeSnapshot = structuredClone(state);
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'COMMIT') {
      activeSnapshot = null;
      if (txCtx) {
        releaseAllLocks(txCtx.heldLocks);
        if (txCtx.releaseTx) {
          const fn = txCtx.releaseTx;
          txCtx.releaseTx = null;
          fn();
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'ROLLBACK') {
      if (activeSnapshot) {
        state = activeSnapshot;
        activeSnapshot = null;
      }
      if (txCtx) {
        releaseAllLocks(txCtx.heldLocks);
        if (txCtx.releaseTx) {
          const fn = txCtx.releaseTx;
          txCtx.releaseTx = null;
          fn();
        }
      }
      if (hooks.failNextRollback) {
        hooks.failNextRollback = false;
        throw new Error('simulated rollback connection failure');
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith('SELECT id, role, is_active FROM users WHERE id = $1')) {
      const u = state.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ id: u.id, role: u.role, is_active: u.is_active }] : [], rowCount: u ? 1 : 0 };
    }

    if (sql.startsWith('SELECT id, user_id, line1, line2, city, state, pincode FROM addresses WHERE id = $1 AND user_id = $2')) {
      const a = state.addresses.find((x) => x.id === Number(params[0]) && x.user_id === Number(params[1]));
      return { rows: a ? [{ ...a }] : [], rowCount: a ? 1 : 0 };
    }

    if (sql.startsWith('SELECT key, value FROM store_settings WHERE key IN')) {
      const rows = state.store_settings.filter((s) => ['tax_percentage', 'shipping_fee'].includes(s.key));
      return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
    }
    if (sql.startsWith('SELECT key, value FROM settings WHERE key IN')) {
      const rows = state.settings.filter((s) => ['tax_percentage', 'shipping_fee'].includes(s.key));
      return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
    }

    if (sql.includes('FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE pv.id = $1')) {
      const vid = Number(params[0]);
      if (sql.includes('FOR UPDATE') && txCtx) {
        await acquireRowLock(`variant:${vid}`, txCtx.heldLocks);
      }
      const pv = state.product_variants.find((v) => v.id === vid);
      if (!pv) return { rows: [], rowCount: 0 };
      const p = state.products.find((x) => x.id === pv.product_id);
      if (!p) return { rows: [], rowCount: 0 };
      const img = state.product_images.find((i) => i.product_id === p.id);
      return {
        rows: [{
          ...pv,
          product_name: p.name,
          product_slug: p.slug,
          product_color: p.color,
          product_material: p.material,
          sale_price: p.sale_price,
          is_purchasable: p.is_purchasable,
          is_active: p.is_active,
          image_url: img?.url || null,
        }],
        rowCount: 1,
      };
    }

    if (sql.includes("FROM inventory_reservations WHERE variant_id = $1 AND status = 'active'")) {
      const now = Date.now();
      const reserved = state.inventory_reservations
        .filter((r) => r.variant_id === Number(params[0]) && r.status === 'active' && new Date(r.expires_at).getTime() > now)
        .reduce((sum, r) => sum + Number(r.quantity), 0);
      return { rows: [{ reserved_quantity: reserved }], rowCount: 1 };
    }

    if (sql.startsWith('SELECT * FROM coupons WHERE UPPER(code) = $1 FOR UPDATE')) {
      const code = String(params[0]).toUpperCase();
      if (txCtx) {
        await acquireRowLock(`coupon:${code}`, txCtx.heldLocks);
      }
      const c = state.coupons.find((x) => x.code.toUpperCase() === code);
      return { rows: c ? [{ ...c }] : [], rowCount: c ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE coupons SET times_used = times_used + 1 WHERE id = $1')) {
      const c = state.coupons.find(
        (x) => x.id === Number(params[0]) && x.is_active && (x.usage_limit === null || x.times_used < x.usage_limit)
      );
      if (!c) return { rows: [], rowCount: 0 };
      c.times_used += 1;
      return { rows: [{ ...c }], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO orders (')) {
      const id = ++state.seq.orders;
      const row = {
        id,
        order_number: params[0],
        user_id: Number(params[1]),
        address_id: params[2] !== null && params[2] !== undefined ? Number(params[2]) : null,
        delivery_type: params[3],
        shipping_address: params[4],
        subtotal: params[5],
        discount: params[6],
        tax: params[7],
        shipping: params[8],
        total: params[9],
        status: 'pending',
        notes: params[10],
        tracking_number: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.orders.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO order_items (')) {
      if (hooks.failOnOrderItemInsert) {
        throw new Error('simulated order_items write failure');
      }
      const id = ++state.seq.order_items;
      const qty = Number(params[3]);
      if (!Number.isInteger(qty) || qty <= 0) {
        const err = new Error('CHECK constraint violation on order_items.quantity');
        err.code = '23514';
        throw err;
      }
      state.order_items.push({
        id,
        order_id: Number(params[0]),
        product_id: params[1] !== null ? Number(params[1]) : null,
        variant_id: params[2] !== null ? Number(params[2]) : null,
        quantity: qty,
        unit_price: Number(params[4]),
        product_name: params[5],
        product_slug: params[6],
        product_image_url: params[7],
        sku: params[8],
        size: params[9],
        color: params[10],
        material: params[11],
        image_url: params[12],
        discount_amount: Number(params[13] || 0),
        tax_amount: Number(params[14] || 0),
        line_total: Number(params[15]),
      });
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO inventory_reservations (')) {
      if (hooks.failOnReservationInsert) {
        throw new Error('simulated reservation storage failure');
      }
      const id = ++state.seq.reservations;
      const row = {
        id,
        reservation_code: params[0],
        user_id: Number(params[1]),
        order_id: Number(params[2]),
        product_id: Number(params[3]),
        variant_id: Number(params[4]),
        quantity: Number(params[5]),
        status: 'active',
        expires_at: params[6] instanceof Date ? params[6].toISOString() : new Date(Date.now() + 15 * 60000).toISOString(),
      };
      state.inventory_reservations.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO invoices (')) {
      const id = ++state.seq.invoices;
      const row = {
        id,
        invoice_number: params[0],
        order_id: Number(params[1]),
        amount: Number(params[2]),
        invoice_data: typeof params[3] === 'string' ? JSON.parse(params[3]) : params[3],
        issued_at: new Date().toISOString(),
      };
      state.invoices.push(row);
      return { rows: [{ id }], rowCount: 1 };
    }

    if (sql.includes('FROM orders o JOIN users u ON u.id = o.user_id') && sql.includes('LIMIT 1')) {
      const key = params[0];
      const userIdFilter = params.length > 1 ? Number(params[1]) : null;
      const o = state.orders.find((x) => (typeof key === 'number' ? x.id === key : x.order_number === key));
      if (!o) return { rows: [], rowCount: 0 };
      if (userIdFilter !== null && o.user_id !== userIdFilter) return { rows: [], rowCount: 0 };

      const u = state.users.find((x) => x.id === o.user_id);
      const requireOwnAddress = sql.includes('a.user_id = o.user_id');
      const a = o.address_id
        ? state.addresses.find((x) => x.id === o.address_id && (!requireOwnAddress || x.user_id === o.user_id))
        : null;

      const items = state.order_items
        .filter((oi) => oi.order_id === o.id)
        .map((oi) => ({
          id: oi.id,
          productId: oi.product_id,
          productName: oi.product_name,
          productSlug: oi.product_slug,
          variantId: oi.variant_id,
          size: oi.size,
          sku: oi.sku,
          quantity: oi.quantity,
          unitPrice: oi.unit_price,
          lineTotal: oi.line_total,
        }));

      return {
        rows: [{
          ...o,
          customer_name: u?.full_name || null,
          customer_email: u?.email || null,
          customer_phone: u?.phone || null,
          line1: a?.line1 || null,
          line2: a?.line2 || null,
          city: a?.city || null,
          state: a?.state || null,
          pincode: a?.pincode || null,
          items,
          payment: null,
          invoice_number: state.invoices.find((inv) => inv.order_id === o.id)?.invoice_number || null,
        }],
        rowCount: 1,
      };
    }

    throw new Error(`Unhandled SQL in checkoutSecurity mock DB: ${sql}`);
  }

  return {
    get state() {
      return state;
    },
    get hooks() {
      return hooks;
    },
    reset,
    query: (sql, params) => {
      const prev = globalLockChain;
      const next = prev.then(() => executeQuery(sql, params, null));
      globalLockChain = next.catch(() => {});
      return next;
    },
    connect: async () => {
      const txCtx = { heldLocks: new Set(), releaseTx: null };
      return {
        query: (sql, params) => executeQuery(sql, params, txCtx),
        release: (err) => {
          releaseAllLocks(txCtx.heldLocks);
          if (txCtx.releaseTx) {
            const fn = txCtx.releaseTx;
            txCtx.releaseTx = null;
            fn();
          }
          if (err) {
            hooks.releasedErrors.push(err);
          }
        },
      };
    },
  };
}

let server;
let baseUrl;
let mockDb;
let adminToken;
let aliceToken;
let bobToken;

test.before(async () => {
  mockDb = createTransactionalMockDb();
  pool.query = mockDb.query;
  pool.connect = mockDb.connect;

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}/api`;

  adminToken = jwt.sign({ sub: 1, role: 'admin' }, env.jwt.secret, { expiresIn: '1h' });
  aliceToken = jwt.sign({ sub: 2, role: 'customer' }, env.jwt.secret, { expiresIn: '1h' });
  bobToken = jwt.sign({ sub: 3, role: 'customer' }, env.jwt.secret, { expiresIn: '1h' });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test.beforeEach(() => {
  mockDb.reset();
});

async function api(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body };
}

test('Financial integrity (CRIT-01)', async (t) => {
  mockDb.reset();

  await t.test('1. Client submits a manipulated subtotal -> server ignores and uses DB subtotal', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', subtotal: 1 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.subtotal), 12999);
    assert.equal(Number(res.body.data.total), 12999);
  });

  await t.test('2. Client submits a manipulated discount -> server computes 0 without coupon', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', discount: 12999 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.discount), 0);
    assert.equal(Number(res.body.data.total), 12999);
  });

  await t.test('3. Client submits a manipulated negative tax -> server uses settings tax_percentage', async () => {
    mockDb.reset();
    mockDb.state.store_settings = [{ key: 'tax_percentage', value: '12' }, { key: 'shipping_fee', value: '0' }];
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', tax: -5000 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.tax), 1559.88);
    assert.equal(Number(res.body.data.total), 14558.88);
  });

  await t.test('4. Client submits a manipulated shipping charge -> server applies configured shipping_fee for delivery', async () => {
    mockDb.reset();
    mockDb.state.store_settings = [{ key: 'tax_percentage', value: '0' }, { key: 'shipping_fee', value: '250' }];
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery', shipping: -200 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.shipping), 250);
    assert.equal(Number(res.body.data.total), 13249);
  });

  await t.test('5. Client submits a zero total -> server charges exact computed total', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', total: 0 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.total), 12999);
  });

  await t.test('6. Client submits a negative total -> server ignores and enforces positive total', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', total: -9999 },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.total), 12999);
  });

  await t.test('7. Server recalculates exact total (subtotal - discount + tax + shipping = total) in integer paise', async () => {
    mockDb.reset();
    mockDb.state.store_settings = [{ key: 'tax_percentage', value: '18' }, { key: 'shipping_fee', value: '150' }];
    // Subtotal: 2 * 8499.50 = 16999.00; SAVE10 -> 10% = 1699.90; Taxable = 15299.10; Tax 18% = 2753.84; Shipping = 150.00; Total = 18202.94
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: {
        items: [{ variantId: 202, quantity: 2 }],
        addressId: 10,
        deliveryType: 'delivery',
        couponCode: 'save10',
      },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.subtotal), 16999);
    assert.equal(Number(res.body.data.discount), 1699.9);
    assert.equal(Number(res.body.data.tax), 2753.84);
    assert.equal(Number(res.body.data.shipping), 150);
    assert.equal(Number(res.body.data.total), 18202.94);
  });

  await t.test('8. Server uses authoritative product pricing and ignores spoofed item unitPrice/lineTotal', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: {
        items: [{ variantId: 201, quantity: 2, unitPrice: 1, price: 0.01, lineTotal: 2 }],
        deliveryType: 'pickup',
      },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.subtotal), 25998);
    const oi = mockDb.state.order_items.find((x) => x.order_id === res.body.data.id);
    assert.equal(Number(oi.unit_price), 12999);
    assert.equal(Number(oi.line_total), 25998);
  });

  await t.test('9. Invalid or inactive coupon is rejected', async () => {
    mockDb.reset();
    const missing = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'FAKECODE' },
    });
    assert.equal(missing.status, 400);

    const inactive = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'INACTIVE20' },
    });
    assert.equal(inactive.status, 400);
  });

  await t.test('10. Expired coupon is rejected', async () => {
    mockDb.reset();
    const expired = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'EXPIRED50' },
    });
    assert.equal(expired.status, 400);
    assert.match(expired.body.message, /expired/i);
  });

  await t.test('11. Coupon usage limit is enforced sequentially', async () => {
    mockDb.reset();
    const first = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'ONEUSE' },
    });
    assert.equal(first.status, 201);

    const second = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'ONEUSE' },
    });
    assert.equal(second.status, 400);
    assert.match(second.body.message, /usage limit/i);
  });

  await t.test('12. Concurrent coupon redemption cannot exceed usage limit', async () => {
    mockDb.reset();
    const [r1, r2] = await Promise.all([
      api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'ONEUSE' },
      }),
      api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${bobToken}` },
        body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'ONEUSE' },
      }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [201, 400]);
    assert.equal(mockDb.state.coupons.find((c) => c.code === 'ONEUSE').times_used, 1);
  });

  await t.test('13. Failed order creation does not increment coupon usage', async () => {
    mockDb.reset();
    mockDb.hooks.failOnReservationInsert = true;
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], deliveryType: 'pickup', couponCode: 'ONEUSE' },
    });
    assert.equal(res.status, 500);
    assert.equal(mockDb.state.coupons.find((c) => c.code === 'ONEUSE').times_used, 0);
  });
});

test('Quantity validation (CRIT-02A)', async (t) => {
  await t.test('14. Zero quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 0 }], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('15. Negative quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: -3 }], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('16. Fractional quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1.5 }], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('17. Missing quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201 }], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('18. Null quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: null }], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('19. Non-numeric, empty string, NaN, and Infinity quantities rejected with HTTP 400', async () => {
    mockDb.reset();
    for (const badQty of ['abc', '', true, {}]) {
      const res = await api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: { items: [{ variantId: 201, quantity: badQty }], deliveryType: 'pickup' },
      });
      assert.equal(res.status, 400);
    }
    await assert.rejects(
      () => OrderModel.create(2, { items: [{ variantId: 201, quantity: NaN }], deliveryType: 'pickup' }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => OrderModel.create(2, { items: [{ variantId: 201, quantity: Infinity }], deliveryType: 'pickup' }),
      (err) => err.statusCode === 400
    );
  });

  await t.test('20. Extremely large quantity rejected with HTTP 400', async () => {
    mockDb.reset();
    for (const hugeQty of [101, 9999999999]) {
      const res = await api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: { items: [{ variantId: 201, quantity: hugeQty }], deliveryType: 'pickup' },
      });
      assert.equal(res.status, 400);
    }
  });

  await t.test('21. Empty item list rejected with HTTP 400', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [], deliveryType: 'pickup' },
    });
    assert.equal(res.status, 400);
  });

  await t.test('22. Invalid and nonexistent variant IDs rejected with HTTP 400', async () => {
    mockDb.reset();
    for (const badVid of [0, -1, 1.5, 'abc', null, 999999]) {
      const res = await api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: { items: [{ variantId: badVid, quantity: 1 }], deliveryType: 'pickup' },
      });
      assert.equal(res.status, 400);
    }
  });

  await t.test('23. Duplicate variant IDs are consolidated cleanly into single order item & reservation', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: {
        items: [
          { variantId: 202, quantity: 2 },
          { variantId: 201, quantity: 1 },
          { variantId: 202, quantity: 2 },
        ],
        deliveryType: 'pickup',
      },
    });
    assert.equal(res.status, 201);
    const items = mockDb.state.order_items.filter((oi) => oi.order_id === res.body.data.id);
    assert.equal(items.length, 2);
    assert.equal(items.find((i) => i.variant_id === 202).quantity, 4);
    assert.equal(items.find((i) => i.variant_id === 201).quantity, 1);
  });

  await t.test('24. Consolidated duplicate quantity is checked against stock and rejects overselling', async () => {
    mockDb.reset();
    // variant 202 stock = 4; 3 + 2 = 5 must fail
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: {
        items: [
          { variantId: 202, quantity: 3 },
          { variantId: 202, quantity: 2 },
        ],
        deliveryType: 'pickup',
      },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Insufficient stock/i);
  });

  await t.test('25. Valid integer and safe digit-string quantities remain supported', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: {
        items: [{ variantId: 201, quantity: '2' }],
        addressId: 10,
        deliveryType: 'delivery',
      },
    });
    assert.equal(res.status, 201);
    assert.equal(Number(res.body.data.subtotal), 25998);
  });
});

test('Address ownership (CRIT-02B)', async (t) => {
  await t.test('26. Customer can use their own address and snapshot is stored', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.address_id, 10);
    assert.match(res.body.data.shipping_address, /12 Bespoke Row.*641001/);
  });

  await t.test('27. Customer cannot use another customer addressId', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 403);
    assert.equal(mockDb.state.orders.length, 0);
  });

  await t.test('28. Nonexistent addressId rejected', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 99999, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 403);
  });

  await t.test('29. Deleted addressId rejected', async () => {
    mockDb.reset();
    mockDb.state.addresses = mockDb.state.addresses.filter((a) => a.id !== 10);
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 403);
  });

  await t.test('30. Customer cannot retrieve another customer order address (and SQL join guards legacy rows)', async () => {
    mockDb.reset();
    const bobOrderRes = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 20, deliveryType: 'delivery' },
    });
    assert.equal(bobOrderRes.status, 201);

    const aliceGetRes = await api(`/orders/${bobOrderRes.body.data.id}`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(aliceGetRes.status, 403);
    assert.equal(aliceGetRes.body.data, undefined);

    // Corrupted legacy order owned by Alice pointing to Bob's addressId must still hide Bob's address
    mockDb.state.orders.push({
      id: 999,
      order_number: 'MB-LEGACY-IDOR',
      user_id: 2,
      address_id: 20,
      delivery_type: 'delivery',
      shipping_address: null,
      subtotal: 12999,
      discount: 0,
      tax: 0,
      shipping: 0,
      total: 12999,
      status: 'pending',
    });
    const legacyGet = await api('/orders/999', { headers: { Authorization: `Bearer ${aliceToken}` } });
    assert.equal(legacyGet.status, 200);
    assert.equal(legacyGet.body.data.line1, null);
    assert.equal(legacyGet.body.data.pincode, null);
  });

  await t.test('31. Authorized administrator can still access permitted order details and owner address', async () => {
    mockDb.reset();
    const bobOrderRes = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 20, deliveryType: 'delivery' },
    });
    assert.equal(bobOrderRes.status, 201);

    const adminGetRes = await api(`/orders/${bobOrderRes.body.data.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminGetRes.status, 200);
    assert.equal(adminGetRes.body.data.line1, '99 Victim Villa');
    assert.equal(adminGetRes.body.data.pincode, '600001');
  });

  await t.test('32. User ID supplied in request body cannot override authenticated identity', async () => {
    mockDb.reset();
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { userId: 2, items: [{ variantId: 201, quantity: 1 }], addressId: 20, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.user_id, 3);
  });
});

test('Transaction rollback & integrity', async (t) => {
  await t.test('33. Failed order creation rolls back order and order_items data', async () => {
    mockDb.reset();
    mockDb.hooks.failOnOrderItemInsert = true;
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 500);
    assert.equal(mockDb.state.orders.length, 0);
    assert.equal(mockDb.state.order_items.length, 0);
  });

  await t.test('34. Failed order creation rolls back coupon usage', async () => {
    mockDb.reset();
    mockDb.hooks.failOnReservationInsert = true;
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery', couponCode: 'SAVE10' },
    });
    assert.equal(res.status, 500);
    assert.equal(mockDb.state.coupons.find((c) => c.code === 'SAVE10').times_used, 0);
  });

  await t.test('35. Failed order creation does not leave partial reservations or invoices', async () => {
    mockDb.reset();
    mockDb.hooks.failOnReservationInsert = true;
    const res = await api('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' },
    });
    assert.equal(res.status, 500);
    assert.equal(mockDb.state.inventory_reservations.length, 0);
    assert.equal(mockDb.state.invoices.length, 0);
  });

  await t.test('36. Original operation errors are preserved even when ROLLBACK fails and client is evicted', async () => {
    mockDb.reset();
    mockDb.hooks.failOnReservationInsert = true;
    mockDb.hooks.failNextRollback = true;
    await assert.rejects(
      () => OrderModel.create(2, { items: [{ variantId: 201, quantity: 1 }], addressId: 10, deliveryType: 'delivery' }),
      (err) => /simulated reservation storage failure/.test(err.message)
    );
    assert.equal(mockDb.hooks.releasedErrors.length, 1);
    assert.match(mockDb.hooks.releasedErrors[0].message, /simulated rollback connection failure/i);
  });
});
