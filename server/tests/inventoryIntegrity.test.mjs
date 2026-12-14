/**
 * Majestic Blazer — Task 5.2 Inventory Protection & Reservation Integrity Regression Suite
 *
 * Isolated test suite using an in-memory transactional mock PostgreSQL pool with
 * deterministic per-row FOR UPDATE async mutexes and atomic BEGIN/COMMIT/ROLLBACK snapshots.
 * Never connects to production `defaultdb`, never triggers external gateways or emails.
 *
 * Covers Task 5.2 findings:
 * - HIGH-01: Safe reservation confirmation (locking, missing/invalid fails, underflow guard, idempotency, rollback)
 * - HIGH-02: Product deletion protection against active/unresolved reservations & concurrent races
 * - MED-03: Ascending variant locking order, reservation-aware available stock & low-stock reporting
 * - Shared transaction safety (`server/src/utils/transaction.js`)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.DB_HOST || 'localhost';
process.env.DB_USER = process.env.DB_USER || 'test_user';
process.env.DB_NAME = process.env.DB_NAME || 'test_db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_task52_inventory_32chars';
process.env.ALLOW_PAYMENT_MOCK = 'true';

const { pool } = await import('../src/config/db.js');
const { env } = await import('../src/config/env.js');
const { default: app } = await import('../src/app.js');
const Reservation = await import('../src/models/reservationModel.js');
const Product = await import('../src/models/productModel.js');
const Order = await import('../src/models/orderModel.js');
const Analytics = await import('../src/models/analyticsModel.js');
const { runInTransaction } = await import('../src/utils/transaction.js');

function createInventoryMockDb() {
  const futureIso = () => new Date(Date.now() + 15 * 60_000).toISOString();
  const pastIso = () => new Date(Date.now() - 10 * 60_000).toISOString();

  const makeInitialState = () => ({
    seq: {
      orders: 500,
      order_items: 2000,
      reservations: 3000,
      invoices: 4000,
      payments: 5000,
      audit_logs: 6000,
    },
    users: [
      { id: 1, full_name: 'Admin User', email: 'admin@test.local', phone: '9000000001', role: 'admin', is_active: true },
      { id: 2, full_name: 'Alice Customer', email: 'alice@test.local', phone: '9000000002', role: 'customer', is_active: true },
      { id: 3, full_name: 'Bob Customer', email: 'bob@test.local', phone: '9000000003', role: 'customer', is_active: true },
    ],
    categories: [
      { id: 1, name: 'Luxury Blazers', slug: 'luxury-blazers', is_active: true },
    ],
    products: [
      {
        id: 10,
        category_id: 1,
        name: 'Royal Double Breasted Blazer',
        slug: 'royal-double-breasted',
        color: 'Black',
        material: 'Cashmere Wool',
        sale_price: '14999.00',
        original_price: '18999.00',
        is_purchasable: true,
        is_active: true,
      },
      {
        id: 11,
        category_id: 1,
        name: 'Noir Silk Tuxedo',
        slug: 'noir-silk-tuxedo',
        color: 'Noir',
        material: 'Silk',
        sale_price: '18999.00',
        original_price: '21999.00',
        is_purchasable: true,
        is_active: true,
      },
    ],
    product_images: [
      { id: 1, product_id: 10, url: '/assets/products/royal.webp', alt_text: 'Royal', is_primary: true, sort_order: 1 },
      { id: 2, product_id: 11, url: '/assets/products/noir.webp', alt_text: 'Noir', is_primary: true, sort_order: 1 },
    ],
    product_variants: [
      { id: 105, product_id: 10, sku: 'MB-RDB-38R', size: '38R', stock_quantity: 5 },
      { id: 201, product_id: 10, sku: 'MB-RDB-40R', size: '40R', stock_quantity: 6 },
      { id: 302, product_id: 10, sku: 'MB-RDB-42R', size: '42R', stock_quantity: 4 },
      { id: 401, product_id: 11, sku: 'MB-NST-40R', size: '40R', stock_quantity: 1 },
    ],
    orders: [
      { id: 501, order_number: 'MB-ORD-501', user_id: 2, delivery_type: 'pickup', subtotal: 14999, discount: 0, tax: 0, shipping: 0, total: 14999, status: 'pending' },
      { id: 502, order_number: 'MB-ORD-502', user_id: 2, delivery_type: 'pickup', subtotal: 44997, discount: 0, tax: 0, shipping: 0, total: 44997, status: 'pending' },
      { id: 503, order_number: 'MB-ORD-503', user_id: 3, delivery_type: 'pickup', subtotal: 14999, discount: 0, tax: 0, shipping: 0, total: 14999, status: 'pending' },
    ],
    order_items: [
      { id: 2001, order_id: 501, product_id: 10, variant_id: 105, quantity: 2, unit_price: 14999, product_name: 'Royal Double Breasted Blazer', product_slug: 'royal-double-breasted', sku: 'MB-RDB-38R', size: '38R', line_total: 29998 },
    ],
    inventory_reservations: [],
    payments: [],
    invoices: [],
    audit_logs: [],
    store_settings: [
      { key: 'tax_percentage', value: '0' },
      { key: 'shipping_fee', value: '0' },
    ],
    settings: [
      { key: 'tax_percentage', value: '0' },
      { key: 'shipping_fee', value: '0' },
    ],
  });

  let state = makeInitialState();
  let activeSnapshot = null;
  let globalChain = Promise.resolve();
  const rowLocks = new Map();

  let trace = {
    variantLockOrder: [],
    releasedErrors: [],
    hooks: {
      failOnUpdateVariantStockId: null,
      failOnReservationCompleteId: null,
      failNextRollback: false,
      yieldInsideVariantLock: null,
    },
  };

  function reset() {
    state = makeInitialState();
    activeSnapshot = null;
    rowLocks.clear();
    trace = {
      variantLockOrder: [],
      releasedErrors: [],
      hooks: {
        failOnUpdateVariantStockId: null,
        failOnReservationCompleteId: null,
        failNextRollback: false,
        yieldInsideVariantLock: null,
      },
    };
  }

  function seedFutureIso() {
    return futureIso();
  }
  function seedPastIso() {
    return pastIso();
  }

  async function acquireRowLock(key, heldSet) {
    if (heldSet.has(key)) return;
    while (rowLocks.has(key)) {
      await rowLocks.get(key);
    }
    let releaseFn;
    const lockPromise = new Promise((resolve) => {
      releaseFn = resolve;
    });
    rowLocks.set(key, Object.assign(lockPromise, { releaseFn }));
    heldSet.add(key);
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

  function computeVariantActiveReserved(variantId, excludeOrderId = null) {
    const now = Date.now();
    return state.inventory_reservations
      .filter(
        (r) =>
          r.variant_id === variantId &&
          r.status === 'active' &&
          new Date(r.expires_at).getTime() > now &&
          (excludeOrderId === null || r.order_id !== excludeOrderId)
      )
      .reduce((s, r) => s + Number(r.quantity), 0);
  }

  async function executeQuery(sqlText, params = [], txCtx = null) {
    const sql = sqlText.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN') {
      if (txCtx) txCtx.releaseTx = await acquireTxMutex();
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
      if (trace.hooks.failNextRollback) {
        trace.hooks.failNextRollback = false;
        throw new Error('simulated_rollback_network_failure: postgres://admin:SecretPass123@host/db');
      }
      return { rows: [], rowCount: 0 };
    }

    // Users / Settings
    if (sql.startsWith('SELECT id, role, is_active FROM users WHERE id = $1')) {
      const u = state.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ id: u.id, role: u.role, is_active: u.is_active }] : [], rowCount: u ? 1 : 0 };
    }
    if (sql.startsWith("SELECT id, full_name, email, phone, role, is_active FROM users WHERE id = $1 AND role = 'customer'")) {
      const u = state.users.find((x) => x.id === Number(params[0]) && x.role === 'customer');
      return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
    }
    if (sql.startsWith('SELECT key, value FROM store_settings WHERE key IN')) {
      return { rows: structuredClone(state.store_settings), rowCount: state.store_settings.length };
    }
    if (sql.startsWith('SELECT key, value FROM settings WHERE key IN')) {
      return { rows: structuredClone(state.settings), rowCount: state.settings.length };
    }
    if (sql.startsWith("SELECT value FROM settings WHERE key = 'tax_percentage'")) {
      const t = state.settings.find((s) => s.key === 'tax_percentage');
      return { rows: t ? [{ value: t.value }] : [], rowCount: t ? 1 : 0 };
    }

    // Variant stock summary (getVariantStockSummary / getAvailableStock)
    if (sql.includes('AS available_stock, pv.stock_quantity::INTEGER AS physical_stock') && sql.includes('FROM product_variants pv WHERE pv.id = $1')) {
      const vid = Number(params[0]);
      const pv = state.product_variants.find((v) => v.id === vid);
      if (!pv) return { rows: [], rowCount: 0 };
      const reserved = computeVariantActiveReserved(vid);
      const avail = Math.max(0, Number(pv.stock_quantity) - reserved);
      return {
        rows: [{
          physical_stock: Number(pv.stock_quantity),
          reserved_stock: reserved,
          available_stock: avail,
        }],
        rowCount: 1,
      };
    }

    // Variant locking: confirmReservationsForOrder, Order.create, reserveInventory, posController, adjustStock, Product.remove, Order.updateStatus
    if (sql.startsWith('SELECT id, product_id, sku, size, stock_quantity FROM product_variants WHERE id = $1 FOR UPDATE')) {
      const vid = Number(params[0]);
      if (txCtx) await acquireRowLock(`variant:${vid}`, txCtx.heldLocks);
      trace.variantLockOrder.push(vid);
      if (trace.hooks.yieldInsideVariantLock) {
        await trace.hooks.yieldInsideVariantLock(vid);
      }
      const pv = state.product_variants.find((v) => v.id === vid);
      return { rows: pv ? [structuredClone(pv)] : [], rowCount: pv ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id FROM product_variants WHERE id = $1 FOR UPDATE')) {
      const vid = Number(params[0]);
      if (txCtx) await acquireRowLock(`variant:${vid}`, txCtx.heldLocks);
      trace.variantLockOrder.push(vid);
      const pv = state.product_variants.find((v) => v.id === vid);
      return { rows: pv ? [{ id: pv.id }] : [], rowCount: pv ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id, sku, size, stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY id ASC FOR UPDATE')) {
      const pid = Number(params[0]);
      const rows = state.product_variants
        .filter((v) => v.product_id === pid)
        .sort((a, b) => a.id - b.id);
      for (const pv of rows) {
        if (txCtx) await acquireRowLock(`variant:${pv.id}`, txCtx.heldLocks);
        trace.variantLockOrder.push(pv.id);
      }
      return { rows: rows.map((r) => structuredClone(r)), rowCount: rows.length };
    }
    if (sql.includes('FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE pv.id = $1')) {
      const vid = Number(params[0]);
      if (sql.includes('FOR UPDATE') && txCtx) {
        await acquireRowLock(`variant:${vid}`, txCtx.heldLocks);
        trace.variantLockOrder.push(vid);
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
          product_image_url: img?.url || null,
        }],
        rowCount: 1,
      };
    }

    // Active reservation count queries
    if (sql.includes("FROM inventory_reservations WHERE variant_id = $1 AND status = 'active'") && sql.includes('AND order_id != $2')) {
      const reserved = computeVariantActiveReserved(Number(params[0]), Number(params[1]));
      return { rows: [{ other_reserved: reserved }], rowCount: 1 };
    }
    if (sql.includes("FROM inventory_reservations WHERE variant_id = $1 AND status = 'active'")) {
      const reserved = computeVariantActiveReserved(Number(params[0]));
      return { rows: [{ reserved_quantity: reserved, active_reserved: reserved }], rowCount: 1 };
    }

    // Reservation queries
    if (sql.startsWith('SELECT * FROM inventory_reservations WHERE order_id = $1 ORDER BY variant_id ASC, id ASC')) {
      const rows = state.inventory_reservations
        .filter((r) => r.order_id === Number(params[0]))
        .sort((a, b) => a.variant_id - b.variant_id || a.id - b.id)
        .map((r) => structuredClone(r));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO inventory_reservations (')) {
      const id = ++state.seq.reservations;
      const mins = Number(params[6] || 15);
      const row = {
        id,
        reservation_code: params[0],
        user_id: Number(params[1]),
        order_id: Number(params[2]),
        product_id: Number(params[3]),
        variant_id: Number(params[4]),
        quantity: Number(params[5]),
        status: 'active',
        payment_id: null,
        expires_at: new Date(Date.now() + mins * 60_000).toISOString(),
      };
      state.inventory_reservations.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE product_variants SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND stock_quantity >= $1')) {
      const qty = Number(params[0]);
      const vid = Number(params[1]);
      if (trace.hooks.failOnUpdateVariantStockId === vid) {
        throw new Error(`injected stock deduction failure on variant ${vid}`);
      }
      const pv = state.product_variants.find((v) => v.id === vid && v.stock_quantity >= qty);
      if (!pv) return { rows: [], rowCount: 0 };
      pv.stock_quantity -= qty;
      return { rows: [{ id: pv.id, stock_quantity: pv.stock_quantity }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE product_variants SET stock_quantity = stock_quantity + $1 WHERE id = $2')) {
      const pv = state.product_variants.find((v) => v.id === Number(params[1]));
      if (pv) pv.stock_quantity += Number(params[0]);
      return { rows: pv ? [{ id: pv.id }] : [], rowCount: pv ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE product_variants SET stock_quantity = $1 WHERE id = $2')) {
      const pv = state.product_variants.find((v) => v.id === Number(params[1]));
      if (!pv) return { rows: [], rowCount: 0 };
      pv.stock_quantity = Number(params[0]);
      return { rows: [structuredClone(pv)], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE inventory_reservations SET status = 'completed'")) {
      const rid = Number(params[1]);
      if (trace.hooks.failOnReservationCompleteId === rid) {
        throw new Error(`injected reservation completion failure on reservation ${rid}`);
      }
      const r = state.inventory_reservations.find(
        (x) => x.id === rid && x.order_id === Number(params[2]) && x.status === 'active'
      );
      if (!r) return { rows: [], rowCount: 0 };
      r.status = 'completed';
      r.payment_id = params[0] ?? r.payment_id;
      return { rows: [{ id: r.id }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE inventory_reservations SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE order_id = $2 AND status = \'active\'')) {
      const matched = state.inventory_reservations.filter(
        (r) => r.order_id === Number(params[1]) && r.status === 'active'
      );
      for (const r of matched) {
        r.status = params[0];
      }
      return { rows: matched.map((r) => ({ id: r.id, variant_id: r.variant_id, quantity: r.quantity })), rowCount: matched.length };
    }

    // Product deletion & product listing/get endpoints
    if (sql.startsWith('SELECT id, name, slug, category_id, color, material FROM products WHERE id = $1')) {
      const p = state.products.find((x) => x.id === Number(params[0]));
      return { rows: p ? [{ id: p.id, name: p.name, slug: p.slug, category_id: p.category_id, color: p.color, material: p.material }] : [], rowCount: p ? 1 : 0 };
    }
    if (sql.includes('FROM inventory_reservations ir LEFT JOIN orders o ON o.id = ir.order_id') && sql.includes('ir.product_id = $1')) {
      const pid = Number(params[0]);
      const variantIds = new Set(state.product_variants.filter((v) => v.product_id === pid).map((v) => v.id));
      const now = Date.now();
      const blocking = state.inventory_reservations
        .filter((r) => (r.product_id === pid || variantIds.has(r.variant_id)) && r.status === 'active')
        .filter((r) => {
          const ord = state.orders.find((o) => o.id === r.order_id);
          const unexpired = new Date(r.expires_at).getTime() > now;
          return unexpired || !ord || !['cancelled', 'delivered', 'refunded'].includes(ord.status);
        })
        .map((r) => {
          const ord = state.orders.find((o) => o.id === r.order_id);
          return { ...r, order_number: ord?.order_number || null, order_status: ord?.status || null };
        });
      return { rows: blocking, rowCount: blocking.length };
    }
    if (sql.startsWith('UPDATE order_items oi SET product_name =')) {
      const pid = Number(params[0]);
      const p = state.products.find((x) => x.id === pid);
      if (p) {
        const img = state.product_images.find((i) => i.product_id === pid);
        for (const oi of state.order_items) {
          const pv = state.product_variants.find((v) => v.id === oi.variant_id);
          if (oi.product_id === pid || pv?.product_id === pid) {
            oi.product_name = oi.product_name || p.name;
            oi.product_slug = oi.product_slug || p.slug;
            oi.sku = oi.sku || pv?.sku || null;
            oi.size = oi.size || pv?.size || null;
            oi.image_url = oi.image_url || oi.product_image_url || img?.url || null;
            oi.product_image_url = oi.product_image_url || oi.image_url || img?.url || null;
            oi.line_total = oi.line_total ?? Number((oi.quantity * oi.unit_price).toFixed(2));
            oi.product_id = null;
            oi.variant_id = null;
          }
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('DELETE FROM products WHERE id = $1')) {
      const pid = Number(params[0]);
      const idx = state.products.findIndex((x) => x.id === pid);
      if (idx === -1) return { rows: [], rowCount: 0 };
      const [deleted] = state.products.splice(idx, 1);
      const removedVariantIds = new Set(state.product_variants.filter((v) => v.product_id === pid).map((v) => v.id));
      state.product_variants = state.product_variants.filter((v) => v.product_id !== pid);
      state.product_images = state.product_images.filter((i) => i.product_id !== pid);
      state.inventory_reservations = state.inventory_reservations.filter((r) => r.product_id !== pid && !removedVariantIds.has(r.variant_id));
      return { rows: [{ id: deleted.id, name: deleted.name, slug: deleted.slug, category_id: deleted.category_id }], rowCount: 1 };
    }

    // Product detail & variants queries
    if (sql.includes('FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = $1')) {
      const p = state.products.find((x) => x.id === Number(params[0]));
      if (!p) return { rows: [], rowCount: 0 };
      const c = state.categories.find((x) => x.id === p.category_id);
      return { rows: [{ ...p, category_name: c?.name, category_slug: c?.slug }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id, url, alt_text, is_primary, sort_order FROM product_images')) {
      const rows = state.product_images.filter((i) => i.product_id === Number(params[0]));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('FROM product_variants pv WHERE pv.product_id = $1')) {
      const rows = state.product_variants
        .filter((v) => v.product_id === Number(params[0]))
        .sort((a, b) => a.id - b.id)
        .map((pv) => {
          const reserved = computeVariantActiveReserved(pv.id);
          const avail = Math.max(0, Number(pv.stock_quantity) - reserved);
          return {
            id: pv.id,
            sku: pv.sku,
            size: pv.size,
            physical_stock: Number(pv.stock_quantity),
            reserved_stock: reserved,
            available_stock: avail,
            stock_quantity: avail,
          };
        });
      return { rows, rowCount: rows.length };
    }

    // Orders & POS
    if (sql.startsWith('SELECT * FROM orders WHERE id = $1 FOR UPDATE')) {
      const o = state.orders.find((x) => x.id === Number(params[0]));
      return { rows: o ? [structuredClone(o)] : [], rowCount: o ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO orders (')) {
      const id = ++state.seq.orders;
      const isPos = sql.includes("'pos'");
      const row = isPos
        ? {
            id,
            order_number: params[0],
            user_id: Number(params[1]),
            address_id: null,
            delivery_type: 'pos',
            shipping_address: params[2],
            subtotal: params[3],
            discount: params[4],
            tax: params[5],
            shipping: params[6],
            total: params[7],
            status: params[8],
            notes: params[9] || null,
          }
        : {
            id,
            order_number: params[0],
            user_id: Number(params[1]),
            address_id: params[2] ?? null,
            delivery_type: params[3],
            shipping_address: params[4],
            subtotal: params[5],
            discount: params[6],
            tax: params[7],
            shipping: params[8],
            total: params[9],
            status: 'pending',
            notes: params[10] || null,
          };
      state.orders.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO order_items (')) {
      const id = ++state.seq.order_items;
      const row = {
        id,
        order_id: Number(params[0]),
        product_id: params[1] ?? null,
        variant_id: params[2] ?? null,
        quantity: Number(params[3]),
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
      };
      state.order_items.push(row);
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT variant_id, quantity FROM order_items WHERE order_id = $1')) {
      const rows = state.order_items
        .filter((oi) => oi.order_id === Number(params[0]))
        .map((oi) => ({ variant_id: oi.variant_id, quantity: oi.quantity }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO payments (')) {
      const id = ++state.seq.payments;
      const row = { id, order_id: Number(params[0]), status: params[6] || 'paid', provider: 'manual' };
      state.payments.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO invoices (')) {
      const id = ++state.seq.invoices;
      const row = { id, invoice_number: params[0], order_id: Number(params[1]), amount: params[2] };
      state.invoices.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE orders SET status = $1')) {
      const o = state.orders.find((x) => x.id === Number(params[3]));
      if (!o) return { rows: [], rowCount: 0 };
      o.status = params[0];
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (sql.includes('FROM payments') && sql.includes('WHERE order_id = $1')) {
      const rows = state.payments
        .filter((p) => p.order_id === Number(params[0]))
        .sort((a, b) => a.id - b.id)
        .map((p) => structuredClone(p));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith("UPDATE payments SET status = 'failed' WHERE order_id = $1")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      const id = ++state.seq.audit_logs;
      state.audit_logs.push({ id, action: params[1], entity_type: params[2], entity_id: params[3] });
      return { rows: [{ id }], rowCount: 1 };
    }

    // Inventory Controller & Analytics Model low-stock & overview queries
    if (sql.includes('pv.stock_quantity::INTEGER AS physical_stock') && sql.includes('available_quantity')) {
      const lowOnly = sql.includes('<= 2');
      const rows = state.product_variants
        .map((pv) => {
          const p = state.products.find((x) => x.id === pv.product_id);
          const c = state.categories.find((x) => x.id === p?.category_id);
          const reserved = computeVariantActiveReserved(pv.id);
          const avail = Math.max(0, Number(pv.stock_quantity) - reserved);
          return {
            ...pv,
            product_name: p?.name,
            product_slug: p?.slug,
            is_purchasable: p?.is_purchasable,
            category_name: c?.name,
            physical_stock: Number(pv.stock_quantity),
            reserved_quantity: reserved,
            reserved_stock: reserved,
            available_quantity: avail,
            available_stock: avail,
          };
        })
        .filter((r) => !lowOnly || r.available_stock <= 2);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('WITH variant_stock AS (')) {
      const stats = state.product_variants.map((pv) => {
        const reserved = computeVariantActiveReserved(pv.id);
        const avail = Math.max(0, Number(pv.stock_quantity) - reserved);
        return {
          product_id: pv.product_id,
          physical_stock: Number(pv.stock_quantity),
          reserved_stock: reserved,
          available_stock: avail,
        };
      });
      const lowVars = stats.filter((s) => s.available_stock <= 2);
      return {
        rows: [{
          total_stock: stats.reduce((s, x) => s + x.physical_stock, 0),
          total_reserved_stock: stats.reduce((s, x) => s + x.reserved_stock, 0),
          total_available_stock: stats.reduce((s, x) => s + x.available_stock, 0),
          low_stock_products: new Set(lowVars.map((x) => x.product_id)).size,
          low_stock_variants: lowVars.length,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('WHERE health.available_stock <= 2')) {
      const rows = state.product_variants
        .map((pv) => {
          const p = state.products.find((x) => x.id === pv.product_id);
          const reserved = computeVariantActiveReserved(pv.id);
          const avail = Math.max(0, Number(pv.stock_quantity) - reserved);
          return {
            product_name: p?.name,
            sku: pv.sku,
            size: pv.size,
            stock_quantity: Number(pv.stock_quantity),
            physical_stock: Number(pv.stock_quantity),
            reserved_stock: reserved,
            available_stock: avail,
          };
        })
        .filter((r) => r.available_stock <= 2)
        .sort((a, b) => a.available_stock - b.available_stock || a.physical_stock - b.physical_stock);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT COUNT(*) AS total_orders')) {
      return { rows: [{ total_orders: state.orders.length, total_sales_revenue: 0, pending_orders: 0, confirmed_orders: 0, shipped_orders: 0, delivered_orders: 0, cancelled_orders: 0 }], rowCount: 1 };
    }
    if (sql.startsWith("SELECT COUNT(*) AS total_customers")) return { rows: [{ total_customers: 2 }], rowCount: 1 };
    if (sql.startsWith('SELECT COUNT(*) AS total_products')) return { rows: [{ total_products: state.products.length }], rowCount: 1 };
    if (sql.includes('FROM payments') && sql.includes('pending_payments')) return { rows: [{ pending_payments: 0, successful_payments: 0, failed_payments: 0, refunded_payments: 0 }], rowCount: 1 };
    if (sql.startsWith('SELECT o.id, o.order_number, o.total')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT id, full_name, email')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT p.id, p.name, p.slug, p.sale_price')) return { rows: [], rowCount: 0 };

    // POS product listing
    if (sql.includes('FROM products p JOIN categories c ON c.id = p.category_id') && sql.includes('p.is_active = true AND p.is_purchasable = true')) {
      const rows = state.products.filter((p) => p.is_active && p.is_purchasable).map((p) => ({ ...p, category_name: 'Luxury Blazers', image_url: '/a.webp' }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('pv.stock_quantity AS physical_stock') && sql.includes('WHERE pv.product_id = ANY')) {
      const ids = new Set(params[0]);
      const rows = state.product_variants
        .filter((pv) => ids.has(pv.product_id))
        .map((pv) => {
          const reserved = computeVariantActiveReserved(pv.id);
          return {
            id: pv.id,
            product_id: pv.product_id,
            sku: pv.sku,
            size: pv.size,
            physical_stock: Number(pv.stock_quantity),
            reserved_stock: reserved,
            available_stock: Math.max(0, Number(pv.stock_quantity) - reserved),
          };
        });
      return { rows, rowCount: rows.length };
    }

    throw new Error(`Unhandled SQL in Task 5.2 mock DB: ${sql}`);
  }

  return {
    get state() {
      return state;
    },
    get trace() {
      return trace;
    },
    seedFutureIso,
    seedPastIso,
    reset,
    query: (sql, params) => {
      const next = globalChain.then(() => executeQuery(sql, params, null));
      globalChain = next.catch(() => {});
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
          if (err) trace.releasedErrors.push(err);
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

test.before(async () => {
  mockDb = createInventoryMockDb();
  pool.query = mockDb.query;
  pool.connect = mockDb.connect;

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}/api`;

  adminToken = jwt.sign({ sub: 1, role: 'admin' }, env.jwt.secret, { expiresIn: '1h' });
  aliceToken = jwt.sign({ sub: 2, role: 'customer' }, env.jwt.secret, { expiresIn: '1h' });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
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

test('Reservation confirmation (HIGH-01)', async (t) => {
  await t.test('1. Valid reservation confirms successfully', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    const res = await Reservation.confirmReservationsForOrder(501, 901);
    assert.equal(res.success, true);
    assert.equal(res.count, 1);
    assert.equal(res.alreadyCompleted, false);
    assert.equal(mockDb.state.inventory_reservations[0].status, 'completed');
    assert.equal(mockDb.state.inventory_reservations[0].payment_id, 901);
  });

  await t.test('2. Stock is deducted exactly once', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    await Reservation.confirmReservationsForOrder(501, 901);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 3);
  });

  await t.test('3. Missing expected reservation fails explicitly', async () => {
    mockDb.reset();
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 400 && /No inventory reservations found/i.test(err.message)
    );
  });

  await t.test('4. Insufficient stock fails cleanly', async () => {
    mockDb.reset();
    mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity = 1;
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 409 && /Insufficient physical stock/i.test(err.message)
    );
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 1);
  });

  await t.test('5. Negative stock is never produced even when bypassed manually', async () => {
    mockDb.reset();
    mockDb.state.product_variants.find((v) => v.id === 401).stock_quantity = 0;
    mockDb.state.inventory_reservations.push({
      id: 3002, reservation_code: 'RES-2', user_id: 2, order_id: 501, product_id: 11, variant_id: 401,
      quantity: 1, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    await assert.rejects(() => Reservation.confirmReservationsForOrder(501, 901), (err) => err.statusCode === 409);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 401).stock_quantity, 0);
  });

  await t.test('6. Variant row locking FOR UPDATE is executed before stock deduction', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 1, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    await Reservation.confirmReservationsForOrder(501, 901);
    assert.deepEqual(mockDb.trace.variantLockOrder, [105]);
  });

  await t.test('7. Multiple variants lock in strictly ascending variantId order', async () => {
    mockDb.reset();
    // Inserted in unsorted order: 302, 105, 201
    mockDb.state.inventory_reservations.push(
      { id: 3001, reservation_code: 'RES-A', user_id: 2, order_id: 502, product_id: 10, variant_id: 302, quantity: 1, status: 'active', expires_at: mockDb.seedFutureIso() },
      { id: 3002, reservation_code: 'RES-B', user_id: 2, order_id: 502, product_id: 10, variant_id: 105, quantity: 1, status: 'active', expires_at: mockDb.seedFutureIso() },
      { id: 3003, reservation_code: 'RES-C', user_id: 2, order_id: 502, product_id: 10, variant_id: 201, quantity: 1, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    await Reservation.confirmReservationsForOrder(502, 902);
    assert.deepEqual(mockDb.trace.variantLockOrder, [105, 201, 302]);
  });

  await t.test('8. Failure on second variant rolls back all deductions across earlier variants', async () => {
    mockDb.reset();
    // Variant 105 has stock 5 (needed 2), Variant 302 has stock 1 (needed 3 -> insufficient!)
    mockDb.state.product_variants.find((v) => v.id === 302).stock_quantity = 1;
    mockDb.state.inventory_reservations.push(
      { id: 3001, reservation_code: 'RES-A', user_id: 2, order_id: 502, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() },
      { id: 3002, reservation_code: 'RES-B', user_id: 2, order_id: 502, product_id: 10, variant_id: 302, quantity: 3, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    await assert.rejects(() => Reservation.confirmReservationsForOrder(502, 902));
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 302).stock_quantity, 1);
    assert.ok(mockDb.state.inventory_reservations.every((r) => r.status === 'active'));
  });

  await t.test('9. Failure on reservation completion rolls back all stock deductions and status changes', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 3001, reservation_code: 'RES-A', user_id: 2, order_id: 502, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() },
      { id: 3002, reservation_code: 'RES-B', user_id: 2, order_id: 502, product_id: 10, variant_id: 201, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    mockDb.trace.hooks.failOnReservationCompleteId = 3002;

    await assert.rejects(() => Reservation.confirmReservationsForOrder(502, 902));
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 201).stock_quantity, 6);
    assert.equal(mockDb.state.inventory_reservations.find((r) => r.id === 3001).status, 'active');
    assert.equal(mockDb.state.inventory_reservations.find((r) => r.id === 3002).status, 'active');
  });

  await t.test('10. Repeated confirmation is idempotent and never deducts stock twice', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    const first = await Reservation.confirmReservationsForOrder(501, 901);
    const second = await Reservation.confirmReservationsForOrder(501, 901);
    assert.equal(first.alreadyCompleted, false);
    assert.equal(second.alreadyCompleted, true);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 3);
  });

  await t.test('11. Released reservation cannot be confirmed', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-1', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 1, status: 'released', payment_id: null, expires_at: mockDb.seedFutureIso(),
    });
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 400 && /cancelled or released/i.test(err.message)
    );
  });

  await t.test('12. Expired reservation follows documented expiry policy', async () => {
    mockDb.reset();
    // Case A: Already status = 'expired' -> always rejected
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-EXP', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 1, status: 'expired', payment_id: null, expires_at: mockDb.seedPastIso(),
    });
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 400 && /expired/i.test(err.message)
    );

    // Case B: Un-swept active row past expires_at rejected when another customer hold leaves insufficient available stock
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 3001, reservation_code: 'RES-STALE', user_id: 2, order_id: 501, product_id: 10, variant_id: 105, quantity: 3, status: 'active', expires_at: mockDb.seedPastIso() },
      { id: 3002, reservation_code: 'RES-OTHER', user_id: 3, order_id: 503, product_id: 10, variant_id: 105, quantity: 3, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 400 && /expired.*no longer available/i.test(err.message)
    );
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);
  });

  await t.test('13. Wrong-order reservation cannot be confirmed', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3009, reservation_code: 'RES-B', user_id: 3, order_id: 503, product_id: 10, variant_id: 105,
      quantity: 1, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    // Attempting to confirm order 501 must fail and must NOT consume order 503's reservation
    await assert.rejects(() => Reservation.confirmReservationsForOrder(501, 901));
    assert.equal(mockDb.state.inventory_reservations[0].status, 'active');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);
  });

  await t.test('14. Invalid reservation quantity is rejected', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-BAD', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 0, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    await assert.rejects(
      () => Reservation.confirmReservationsForOrder(501, 901),
      (err) => err.statusCode === 400 && /Invalid reservation quantity/i.test(err.message)
    );
  });
});

test('Product deletion protection (HIGH-02)', async (t) => {
  await t.test('15. Product without active reservations (even with completed history) deletes cleanly', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-DONE', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'completed', expires_at: mockDb.seedFutureIso(),
    });
    mockDb.state.orders[0].status = 'confirmed';
    const delRes = await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.deleted, true);
    assert.equal(mockDb.state.products.some((p) => p.id === 10), false);
  });

  await t.test('16. Product with active reservation is rejected with HTTP 409', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-ACT', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    const delRes = await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 409);
    assert.match(delRes.body.message, /active reservations/i);
    assert.equal(mockDb.state.products.some((p) => p.id === 10), true);
  });

  await t.test('17. Variant-linked active reservation protects product even if product_id mismatched', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3005, reservation_code: 'RES-VAR', user_id: 2, order_id: 501, product_id: 999, variant_id: 201,
      quantity: 1, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    const delRes = await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 409);
    assert.equal(mockDb.state.products.some((p) => p.id === 10), true);
  });

  await t.test('18. Pending order reservation is preserved untouched when deletion fails', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-ACT', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    const delRes = await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 409);
    assert.equal(mockDb.state.inventory_reservations.length, 1);
    assert.equal(mockDb.state.inventory_reservations[0].status, 'active');
  });

  await t.test('19. Failed deletion rolls back and does not modify order_items or products', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-ACT', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    const delRes = await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 409);
    assert.equal(mockDb.state.products.some((p) => p.id === 10), true);
    assert.equal(mockDb.state.order_items[0].product_id, 10);
    assert.equal(mockDb.state.order_items[0].variant_id, 105);
  });

  await t.test('20. Historical order item snapshots remain intact after permitted deletion', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-DONE', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'completed', expires_at: mockDb.seedFutureIso(),
    });
    mockDb.state.orders[0].status = 'confirmed';
    await api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(mockDb.state.order_items[0].product_id, null);
    assert.equal(mockDb.state.order_items[0].variant_id, null);
    assert.equal(mockDb.state.order_items[0].product_name, 'Royal Double Breasted Blazer');
    assert.equal(mockDb.state.order_items[0].sku, 'MB-RDB-38R');
    assert.equal(mockDb.state.order_items[0].line_total, 29998);
  });

  await t.test('21. Concurrent checkout reservation racing with product deletion cannot bypass protection', async () => {
    mockDb.reset();
    const [orderRes, deleteRes] = await Promise.all([
      api('/orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: { items: [{ variantId: 105, quantity: 1 }], deliveryType: 'pickup' },
      }),
      api('/products/10', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
    ]);

    // Either checkout ran first (201 + deletion blocked with 409), OR deletion ran first (200 + checkout rejected 400)
    const pair = [orderRes.status, deleteRes.status];
    assert.ok(
      (pair[0] === 201 && pair[1] === 409) || (pair[0] === 400 && pair[1] === 200),
      `Unexpected concurrent checkout/delete race result: ${JSON.stringify(pair)}`
    );
    if (orderRes.status === 201) {
      assert.equal(mockDb.state.inventory_reservations.some((r) => r.order_id === orderRes.body.data.id && r.status === 'active'), true);
      assert.equal(mockDb.state.products.some((p) => p.id === 10), true);
    }
  });

  await t.test('22. Concurrent reservation confirmation racing with product deletion remains consistent', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-RACE', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso(),
    });

    const [confirmOutcome, deleteRes] = await Promise.all([
      Reservation.confirmReservationsForOrder(501, 901).then((v) => ({ ok: true, v })).catch((err) => ({ ok: false, err })),
      api('/products/10', { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }),
    ]);

    assert.equal(confirmOutcome.ok, true, 'Confirmation must succeed consistently without losing reservation');
    // Regardless of winner: either deletion ran first -> rejected 409 and stock decremented cleanly; OR confirmation completed first -> deletion ran cleanly (200) and order item snapshot preserved!
    assert.ok([200, 409].includes(deleteRes.status));
    assert.equal(mockDb.state.order_items[0].product_name, 'Royal Double Breasted Blazer');
  });
});

test('Stock calculations (MED-03)', async (t) => {
  await t.test('23. Physical stock is returned correctly across stock summary, inventory, and POS', async () => {
    mockDb.reset();
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.physical_stock, 5);
    const posRes = await api('/pos/products', { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(posRes.status, 200);
    const v105 = posRes.body.data.find((p) => p.id === 10).variants.find((v) => v.id === 105);
    assert.equal(v105.physical_stock, 5);
  });

  await t.test('24. Active reserved quantity is calculated correctly', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 1, order_id: 501, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.reserved_stock, 2);
  });

  await t.test('25. Available stock excludes active holds cleanly', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 1, order_id: 501, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.available_stock, 3);
    assert.equal(await Reservation.getAvailableStock(105), 3);
    const prodRes = await api('/products/id/10', { headers: { Authorization: `Bearer ${adminToken}` } });
    const v105 = prodRes.body.data.variants.find((v) => v.id === 105);
    assert.equal(v105.physical_stock, 5);
    assert.equal(v105.reserved_stock, 2);
    assert.equal(v105.available_stock, 3);
    assert.equal(v105.stock_quantity, 3);
  });

  await t.test('26. Released reservations are excluded from reserved stock', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 2, order_id: 502, product_id: 10, variant_id: 105, quantity: 3, status: 'released', expires_at: mockDb.seedFutureIso() }
    );
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.reserved_stock, 0);
    assert.equal(summary.available_stock, 5);
  });

  await t.test('27. Expired reservations (both status=expired and past expires_at) are excluded from reserved stock', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push(
      { id: 3, order_id: 503, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedPastIso() },
      { id: 4, order_id: 501, product_id: 10, variant_id: 105, quantity: 1, status: 'expired', expires_at: mockDb.seedPastIso() }
    );
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.reserved_stock, 0);
    assert.equal(summary.available_stock, 5);
  });

  await t.test('28. Completed reservations are not double-counted after physical stock is deducted', async () => {
    mockDb.reset();
    // Simulate completed order: physical deducted 5 -> 3 and reservation marked completed
    mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity = 3;
    mockDb.state.inventory_reservations.push(
      { id: 4, order_id: 504, product_id: 10, variant_id: 105, quantity: 2, status: 'completed', expires_at: mockDb.seedFutureIso() }
    );
    const summary = await Reservation.getVariantStockSummary(105);
    assert.equal(summary.physical_stock, 3);
    assert.equal(summary.reserved_stock, 0);
    assert.equal(summary.available_stock, 3);
  });

  await t.test('29. Low-stock queries (inventory API, analytics overview, and inventory health) use available stock', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 1, order_id: 501, product_id: 10, variant_id: 105, quantity: 4, status: 'active', expires_at: mockDb.seedFutureIso(),
    });

    const invLow = await api('/inventory?lowStockOnly=true', { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(invLow.status, 200);
    const lowSkus = invLow.body.data.map((r) => r.sku);
    assert.ok(lowSkus.includes('MB-RDB-38R'), 'Variant with physical 5 and available 1 must appear in lowStockOnly=true');
    assert.ok(lowSkus.includes('MB-NST-40R'));
    assert.equal(lowSkus.includes('MB-RDB-40R'), false);

    const overview = await Analytics.getOverview();
    assert.equal(overview.total_stock, 16);
    assert.equal(overview.reserved_stock, 4);
    assert.equal(overview.available_stock, 12);
    assert.equal(overview.low_stock_variants, 2);
    assert.equal(overview.low_stock_products, 2);
    assert.equal(overview.low_stock_count, 2);

    const health = await Analytics.getInventoryHealth();
    const row105 = health.find((h) => h.sku === 'MB-RDB-38R');
    assert.ok(row105);
    assert.equal(row105.physical_stock, 5);
    assert.equal(row105.reserved_stock, 4);
    assert.equal(row105.available_stock, 1);
  });
});

test('Concurrency and locking (MED-03)', async (t) => {
  await t.test('30. Multiple concurrent inventory operations against final unit do not silently oversell', async () => {
    mockDb.reset();
    const [r1, r2, r3] = await Promise.all([
      api('/orders', { method: 'POST', headers: { Authorization: `Bearer ${aliceToken}` }, body: { items: [{ variantId: 401, quantity: 1 }], deliveryType: 'pickup' } }),
      api('/orders', { method: 'POST', headers: { Authorization: `Bearer ${aliceToken}` }, body: { items: [{ variantId: 401, quantity: 1 }], deliveryType: 'pickup' } }),
      api('/orders', { method: 'POST', headers: { Authorization: `Bearer ${aliceToken}` }, body: { items: [{ variantId: 401, quantity: 1 }], deliveryType: 'pickup' } }),
    ]);

    const okCount = [r1, r2, r3].filter((r) => r.status === 201).length;
    assert.equal(okCount, 1);
    assert.equal(await Reservation.getAvailableStock(401), 0);
  });

  await t.test('31. Multi-variant operations lock variants in ascending variantId order across POS, Checkout, Confirm, and Restock', async () => {
    mockDb.reset();
    const posRes = await api('/pos/sales', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        customerId: 2,
        paymentMethod: 'Cash',
        paymentStatus: 'paid',
        items: [
          { variantId: 302, quantity: 1 },
          { variantId: 105, quantity: 1 },
          { variantId: 201, quantity: 1 },
        ],
      },
    });
    assert.equal(posRes.status, 201);

    assert.deepEqual(mockDb.trace.variantLockOrder.slice(0, 3), [105, 201, 302]);
    assert.deepEqual(mockDb.trace.variantLockOrder.slice(3, 6), [105, 201, 302]);
    assert.deepEqual(mockDb.trace.variantLockOrder.slice(6, 9), [105, 201, 302]);

    mockDb.trace.variantLockOrder = [];
    mockDb.state.orders[1].status = 'confirmed';
    mockDb.state.order_items.push(
      { id: 2010, order_id: 502, product_id: 10, variant_id: 302, quantity: 1, unit_price: 14999 },
      { id: 2011, order_id: 502, product_id: 10, variant_id: 105, quantity: 1, unit_price: 14999 }
    );
    await Order.updateStatus(502, { status: 'cancelled', actorRole: 'admin', actorId: 1 });
    assert.deepEqual(mockDb.trace.variantLockOrder, [105, 302]);
  });
});

test('Transaction rollback (Sec 7)', async (t) => {
  await t.test('32. Shared transaction rollback preserves original errors, redacts DSNs, and evicts broken client', async () => {
    mockDb.reset();
    mockDb.trace.hooks.failNextRollback = true;
    const logs = [];
    const origErr = console.error;
    console.error = (...args) => logs.push(args.map(String).join(' '));

    try {
      await assert.rejects(
        () =>
          runInTransaction('Task52TestTx', async (client) => {
            await client.query(
              'UPDATE product_variants SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND stock_quantity >= $1',
              [2, 105]
            );
            throw new Error('root_business_failure');
          }),
        (err) => err.message === 'root_business_failure'
      );
    } finally {
      console.error = origErr;
    }

    assert.equal(mockDb.trace.releasedErrors.length, 1);
    assert.ok(logs.some((line) => line.includes('[REDACTED_DSN]')));
    assert.ok(!logs.some((line) => line.includes('SecretPass123')));
  });

  await t.test('33. No partial inventory changes survive transaction failure', async () => {
    mockDb.reset();
    mockDb.trace.hooks.failOnUpdateVariantStockId = 201;
    mockDb.state.inventory_reservations.push(
      { id: 3001, reservation_code: 'RES-P1', user_id: 2, order_id: 502, product_id: 10, variant_id: 105, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() },
      { id: 3002, reservation_code: 'RES-P2', user_id: 2, order_id: 502, product_id: 10, variant_id: 201, quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso() }
    );
    await assert.rejects(() => Reservation.confirmReservationsForOrder(502, 902));
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 201).stock_quantity, 6);
    assert.ok(mockDb.state.inventory_reservations.every((r) => r.status === 'active'));
  });

  await t.test('34. Repeated reservation release does not restore stock twice or release completed holds', async () => {
    mockDb.reset();
    mockDb.state.inventory_reservations.push({
      id: 3001, reservation_code: 'RES-REL', user_id: 2, order_id: 501, product_id: 10, variant_id: 105,
      quantity: 2, status: 'active', expires_at: mockDb.seedFutureIso(),
    });
    const first = await Reservation.releaseReservationsForOrder(501, 'released', pool);
    const second = await Reservation.releaseReservationsForOrder(501, 'released', pool);
    assert.equal(first.length, 1);
    assert.equal(second.length, 0);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 105).stock_quantity, 5);

    mockDb.state.inventory_reservations.push({
      id: 3002, reservation_code: 'RES-COMP', user_id: 2, order_id: 502, product_id: 10, variant_id: 201,
      quantity: 2, status: 'completed', expires_at: mockDb.seedFutureIso(),
    });
    const third = await Reservation.releaseReservationsForOrder(502, 'released', pool);
    assert.equal(third.length, 0);
    assert.equal(mockDb.state.inventory_reservations[1].status, 'completed');
  });
});
