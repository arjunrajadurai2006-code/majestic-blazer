/**
 * Majestic Blazer — Task 1 Automated Unit & API Integration Tests (Mocked DB Pool)
 *
 * Exercises the real Express application (`app`), auth middleware, validators,
 * Product/Order/Category models, and Invoice/PDF/POS controllers using an
 * in-memory transactional mock PostgreSQL adapter when no live DB is present.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

// Provide safe test-only environment variables BEFORE importing app/env
process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.DB_HOST || 'localhost';
process.env.DB_USER = process.env.DB_USER || 'test_user';
process.env.DB_NAME = process.env.DB_NAME || 'test_db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.ALLOW_PAYMENT_MOCK = 'true';

const { pool } = await import('../src/config/db.js');
const { env } = await import('../src/config/env.js');
const { default: app } = await import('../src/app.js');

function createInMemoryDb() {
  const state = {
    seq: { categories: 10, products: 100, images: 1000, variants: 2000, orders: 3000, order_items: 4000, invoices: 5000, payments: 6000, reservations: 7000, audit_logs: 8000 },
    users: [
      { id: 1, full_name: 'Admin User', email: 'admin@test.local', phone: '9000000001', role: 'admin', is_active: true },
      { id: 2, full_name: 'Genuine Patron', email: 'patron@test.local', phone: '9000000002', role: 'customer', is_active: true },
    ],
    categories: [
      { id: 1, name: 'Formal Blazers', slug: 'formal-blazers', description: 'Formal', parent_id: null, sort_order: 1, is_active: true },
      { id: 2, name: 'Disposable Demo Cat', slug: 'demo-cat', description: 'Demo', parent_id: null, sort_order: 2, is_active: true },
    ],
    products: [],
    product_images: [],
    product_variants: [],
    orders: [],
    order_items: [],
    invoices: [],
    payments: [],
    inventory_reservations: [],
    wishlists: [],
    reviews: [],
    audit_logs: [],
  };

  let snapshot = null;

  function query(sqlText, params = []) {
    const sql = sqlText.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN') {
      snapshot = structuredClone(state);
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'COMMIT') {
      snapshot = null;
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'ROLLBACK') {
      if (snapshot) {
        Object.assign(state, snapshot);
        snapshot = null;
      }
      return { rows: [], rowCount: 0 };
    }

    // Auth lookup
    if (sql.startsWith('SELECT id, role, is_active FROM users WHERE id = $1')) {
      const u = state.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ id: u.id, role: u.role, is_active: u.is_active }] : [], rowCount: u ? 1 : 0 };
    }

    // Categories
    if (sql.startsWith('SELECT c.*,') && sql.includes('FROM categories c')) {
      const onlyActive = sql.includes('WHERE is_active = true');
      const rows = state.categories
        .filter((c) => !onlyActive || c.is_active)
        .map((c) => ({
          ...c,
          products_count: state.products.filter((p) => p.category_id === c.id && p.is_active).length,
          total_products_count: state.products.filter((p) => p.category_id === c.id).length,
        }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT id FROM categories WHERE id = $1')) {
      const c = state.categories.find((x) => x.id === Number(params[0]));
      return { rows: c ? [{ id: c.id }] : [], rowCount: c ? 1 : 0 };
    }
    if (sql.startsWith('SELECT * FROM categories WHERE id = $1')) {
      const c = state.categories.find((x) => x.id === Number(params[0]));
      return { rows: c ? [{ ...c }] : [], rowCount: c ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id, name FROM categories WHERE id = $1')) {
      const c = state.categories.find((x) => x.id === Number(params[0]));
      return { rows: c ? [{ id: c.id, name: c.name }] : [], rowCount: c ? 1 : 0 };
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS total FROM products WHERE category_id = $1')) {
      const total = state.products.filter((p) => p.category_id === Number(params[0])).length;
      return { rows: [{ total }], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM categories WHERE id = $1')) {
      const id = Number(params[0]);
      const idx = state.categories.findIndex((c) => c.id === id);
      if (idx === -1) return { rows: [], rowCount: 0 };
      if (state.products.some((p) => p.category_id === id)) {
        const err = new Error('foreign key violation');
        err.code = '23503';
        throw err;
      }
      state.categories.splice(idx, 1);
      return { rows: [], rowCount: 1 };
    }

    // Products list count & items
    if (sql.startsWith('SELECT COUNT(*) AS total FROM products p JOIN categories c ON c.id = p.category_id')) {
      const activeOnly = sql.includes('p.is_active = true');
      let items = state.products.filter((p) => !activeOnly || p.is_active);
      if (sql.includes('c.slug = $1')) {
        const cat = state.categories.find((c) => c.slug === params[0]);
        items = cat ? items.filter((p) => p.category_id === cat.id) : [];
      }
      return { rows: [{ total: items.length }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT p.id, p.name, p.slug, p.description')) {
      const activeOnly = sql.includes('p.is_active = true');
      let items = state.products.filter((p) => !activeOnly || p.is_active);
      if (sql.includes('c.slug = $1')) {
        const cat = state.categories.find((c) => c.slug === params[0]);
        items = cat ? items.filter((p) => p.category_id === cat.id) : [];
      }
      if (sql.includes('p.id != $1 AND p.category_id = $2')) {
        items = items.filter((p) => p.id !== Number(params[0]) && p.category_id === Number(params[1]));
      }
      const rows = items.map((p) => {
        const c = state.categories.find((x) => x.id === p.category_id);
        const img = state.product_images.find((i) => i.product_id === p.id);
        return {
          ...p,
          category_name: c?.name || '',
          category_slug: c?.slug || '',
          image_url: img?.url || null,
          avg_rating: 5.0,
          reviews_count: 0,
        };
      });
      return { rows, rowCount: rows.length };
    }

    // Product findBySlug / findById
    if (sql.includes('FROM products p JOIN categories c ON c.id = p.category_id WHERE p.slug = $1')) {
      const p = state.products.find((x) => x.slug === params[0] && x.is_active);
      if (!p) return { rows: [], rowCount: 0 };
      const c = state.categories.find((x) => x.id === p.category_id);
      return { rows: [{ ...p, category_name: c?.name, category_slug: c?.slug, avg_rating: 5.0, reviews_count: 0 }], rowCount: 1 };
    }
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
      const rows = state.product_variants.filter((v) => v.product_id === Number(params[0]));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('FROM reviews r JOIN users u')) {
      return { rows: [], rowCount: 0 };
    }

    // Product create / update / delete
    if (sql.startsWith('INSERT INTO products (')) {
      const id = ++state.seq.products;
      state.products.push({
        id,
        category_id: Number(params[0]),
        name: params[1],
        slug: params[2],
        description: params[3],
        color: params[4],
        material: params[5],
        fit: params[6],
        care_instructions: params[7],
        is_purchasable: params[8],
        is_featured: params[9],
        sale_price: params[10],
        original_price: params[11],
        is_active: params[12],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE products SET category_id = $1')) {
      const p = state.products.find((x) => x.id === Number(params[13]));
      if (!p) return { rows: [], rowCount: 0 };
      p.category_id = Number(params[0]);
      p.name = params[1];
      p.slug = params[2];
      p.sale_price = params[10];
      p.is_active = params[12];
      return { rows: [{ id: p.id }], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM product_images WHERE product_id = $1')) {
      state.product_images = state.product_images.filter((i) => i.product_id !== Number(params[0]));
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO product_images')) {
      const id = ++state.seq.images;
      state.product_images.push({ id, product_id: Number(params[0]), url: params[1], alt_text: params[2], is_primary: params[3], sort_order: params[4] });
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO product_variants')) {
      const productId = Number(params[0]);
      const sku = params[1];
      const size = params[2];
      const qty = Number(params[3]);
      const existing = state.product_variants.find((v) => v.product_id === productId && v.size === size);
      if (existing) {
        existing.sku = sku;
        existing.stock_quantity = qty;
        return { rows: [{ id: existing.id }], rowCount: 1 };
      }
      const id = ++state.seq.variants;
      state.product_variants.push({ id, product_id: productId, sku, size, stock_quantity: qty });
      return { rows: [{ id }], rowCount: 1 };
    }

    if (sql.startsWith('SELECT id, sku, size, stock_quantity FROM product_variants WHERE product_id = $1')) {
      const pid = Number(params[0]);
      const rows = state.product_variants
        .filter((v) => v.product_id === pid)
        .sort((a, b) => a.id - b.id);
      return { rows, rowCount: rows.length };
    }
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
          if (oi.product_id === pid) {
            const pv = state.product_variants.find((v) => v.id === oi.variant_id);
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
      // Cascade to child catalog/reservation/review/wishlist tables, ON DELETE SET NULL on order_items
      state.product_images = state.product_images.filter((i) => i.product_id !== pid);
      const removedVariantIds = new Set(state.product_variants.filter((v) => v.product_id === pid).map((v) => v.id));
      state.product_variants = state.product_variants.filter((v) => v.product_id !== pid);
      state.inventory_reservations = state.inventory_reservations.filter((r) => r.product_id !== pid && !removedVariantIds.has(r.variant_id));
      state.wishlists = state.wishlists.filter((w) => w.product_id !== pid);
      state.reviews = state.reviews.filter((r) => r.product_id !== pid);
      for (const oi of state.order_items) {
        if (oi.product_id === pid) oi.product_id = null;
        if (removedVariantIds.has(oi.variant_id)) oi.variant_id = null;
      }
      return { rows: [{ id: deleted.id, name: deleted.name, slug: deleted.slug, category_id: deleted.category_id }], rowCount: 1 };
    }

    // Store settings & addresses lookups
    if (sql.includes('FROM store_settings WHERE key IN') || sql.includes('FROM settings WHERE key IN')) {
      return {
        rows: [
          { key: 'tax_percentage', value: '0' },
          { key: 'shipping_fee', value: '0' },
        ],
        rowCount: 2,
      };
    }

    // Order creation & reservation
    if (sql.includes('FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE pv.id = $1')) {
      const pv = state.product_variants.find((v) => v.id === Number(params[0]));
      if (!pv) return { rows: [], rowCount: 0 };
      const p = state.products.find((x) => x.id === pv.product_id);
      if (!p) return { rows: [], rowCount: 0 };
      const img = state.product_images.find((i) => i.product_id === p.id);
      return {
        rows: [{
          ...pv,
          product_name: p.name,
          product_slug: p.slug,
          product_color: p.color || null,
          product_material: p.material || null,
          sale_price: p.sale_price,
          is_purchasable: p.is_purchasable,
          is_active: p.is_active,
          image_url: img?.url || null,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM inventory_reservations WHERE variant_id = $1 AND status = \'active\'')) {
      const reserved = state.inventory_reservations
        .filter((r) => r.variant_id === Number(params[0]) && r.status === 'active')
        .reduce((s, r) => s + r.quantity, 0);
      return { rows: [{ reserved_quantity: reserved }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO orders (')) {
      const id = ++state.seq.orders;
      const row = {
        id,
        order_number: params[0],
        user_id: Number(params[1]),
        address_id: params[2],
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
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO order_items (')) {
      const id = ++state.seq.order_items;
      state.order_items.push({
        id,
        order_id: Number(params[0]),
        product_id: params[1] != null ? Number(params[1]) : null,
        variant_id: params[2] != null ? Number(params[2]) : null,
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
      });
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO inventory_reservations (')) {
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
        expires_at: new Date(Date.now() + 15 * 60000).toISOString(),
      };
      state.inventory_reservations.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO invoices (')) {
      const id = ++state.seq.invoices;
      state.invoices.push({
        id,
        invoice_number: params[0],
        order_id: Number(params[1]),
        amount: Number(params[2]),
        invoice_data: typeof params[3] === 'string' ? JSON.parse(params[3]) : params[3],
        issued_at: new Date().toISOString(),
      });
      return { rows: [{ id }], rowCount: 1 };
    }

    // Order retrieval (getById & listMine)
    if (sql.includes('FROM orders o JOIN users u ON u.id = o.user_id') && sql.includes('LIMIT 1')) {
      const key = params[0];
      const o = state.orders.find((x) => (typeof key === 'number' ? x.id === key : x.order_number === key));
      if (!o) return { rows: [], rowCount: 0 };
      if (params[1] && o.user_id !== Number(params[1])) return { rows: [], rowCount: 0 };
      const u = state.users.find((x) => x.id === o.user_id);
      const items = state.order_items
        .filter((oi) => oi.order_id === o.id)
        .map((oi) => {
          const p = oi.product_id ? state.products.find((x) => x.id === oi.product_id) : null;
          const pv = oi.variant_id ? state.product_variants.find((x) => x.id === oi.variant_id) : null;
          return {
            id: oi.id,
            productId: oi.product_id,
            productName: oi.product_name || p?.name || 'Removed Garment',
            productSlug: oi.product_slug || p?.slug || null,
            productAvailable: Boolean(p && p.is_active),
            imageUrl: oi.image_url || oi.product_image_url || null,
            variantId: oi.variant_id,
            size: oi.size || pv?.size || null,
            sku: oi.sku || pv?.sku || null,
            quantity: oi.quantity,
            unitPrice: oi.unit_price,
            discountAmount: oi.discount_amount || 0,
            taxAmount: oi.tax_amount || 0,
            lineTotal: oi.line_total ?? oi.quantity * oi.unit_price,
          };
        });
      const inv = state.invoices.find((i) => i.order_id === o.id);
      const pay = state.payments.find((p) => p.order_id === o.id);
      return {
        rows: [{
          ...o,
          customer_name: u?.full_name,
          customer_email: u?.email,
          customer_phone: u?.phone,
          items,
          payment: pay || null,
          invoice_number: inv?.invoice_number || null,
        }],
        rowCount: 1,
      };
    }

    // Invoice lookup & payments
    if (sql.includes('FROM invoices i LEFT JOIN orders o ON o.id = i.order_id')) {
      const key = params[0];
      const inv = state.invoices.find((i) => {
        const ord = state.orders.find((o) => o.id === i.order_id);
        return typeof key === 'number'
          ? (i.id === key || i.order_id === key)
          : (i.invoice_number === key || ord?.order_number === key);
      });
      if (!inv) return { rows: [], rowCount: 0 };
      const ord = state.orders.find((o) => o.id === inv.order_id);
      return { rows: [{ ...inv, user_id: ord?.user_id, order_number: ord?.order_number }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM orders WHERE order_number = $1')) {
      const ord = state.orders.find((o) => o.order_number === params[0]);
      return { rows: ord ? [{ id: ord.id }] : [], rowCount: ord ? 1 : 0 };
    }
    if (sql.startsWith('SELECT * FROM payments WHERE order_id = $1')) {
      const rows = state.payments.filter((p) => p.order_id === Number(params[0]));
      return { rows, rowCount: rows.length };
    }

    // Audit log
    if (sql.startsWith('INSERT INTO audit_logs')) {
      const id = ++state.seq.audit_logs;
      state.audit_logs.push({ id, action: params[1], entity_type: params[2], entity_id: params[3] });
      return { rows: [{ id }], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in mock DB: ${sql}`);
  }

  return {
    state,
    query: async (sql, params) => query(sql, params),
    connect: async () => ({
      query: async (sql, params) => query(sql, params),
      release: () => {},
    }),
  };
}

let server;
let baseUrl;
let mockDb;
let adminToken;
let customerToken;

test.before(async () => {
  mockDb = createInMemoryDb();
  pool.query = mockDb.query;
  pool.connect = mockDb.connect;

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}/api`;

  adminToken = jwt.sign({ sub: 1, role: 'admin' }, env.jwt.secret, { expiresIn: '1h' });
  customerToken = jwt.sign({ sub: 2, role: 'customer' }, env.jwt.secret, { expiresIn: '1h' });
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
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, pdfBuffer: buf };
  }
  const body = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body };
}

test('Test A: Delete an unused product permanently and clear from storefront/APIs', async () => {
  const createRes = await api('/products', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: {
      categoryId: 1,
      name: 'Unused Test Velvet Blazer',
      slug: 'unused-test-velvet-blazer',
      salePrice: 14999,
      originalPrice: 18999,
      isPurchasable: true,
      isActive: true,
      images: [{ url: '/assets/products/test.webp', isPrimary: true }],
      variants: [{ size: '40R', sku: 'MB-UTV-40R', stockQuantity: 3 }],
    },
  });
  assert.equal(createRes.status, 201);
  const createdId = createRes.body.data.id;

  const delRes = await api(`/products/${createdId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deleted, true);
  assert.equal(delRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');

  // Verify permanently removed from products table, storefront slug, and admin list
  assert.equal(mockDb.state.products.some((p) => p.id === createdId), false);
  const slugRes = await api('/products/unused-test-velvet-blazer');
  assert.equal(slugRes.status, 404);
  const idRes = await api(`/products/id/${createdId}`);
  assert.equal(idRes.status, 404);
  const listRes = await api('/products?all=true', { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(listRes.body.data.some((p) => p.id === createdId), false);
});

test('Test B: Delete a previously ordered product while preserving historical order, order item snapshot, and PDF/thermal invoice', async () => {
  const createRes = await api('/products', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: {
      categoryId: 1,
      name: 'Ordered Royal Tuxedo',
      slug: 'ordered-royal-tuxedo',
      salePrice: 19999,
      originalPrice: 24999,
      isPurchasable: true,
      isActive: true,
      images: [{ url: '/assets/products/ordered-tux.webp', isPrimary: true }],
      variants: [{ size: '42R', sku: 'MB-ORT-42R', stockQuantity: 5 }],
    },
  });
  assert.equal(createRes.status, 201);
  const prod = createRes.body.data;
  const variant = prod.variants[0];

  const orderRes = await api('/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${customerToken}` },
    body: {
      items: [{ variantId: variant.id, quantity: 2 }],
      deliveryType: 'pickup',
      discount: 1000,
      tax: 0,
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.body.data;

  // Record payment manually in mock state and finalize order/reservation so order represents a completed purchase
  const paidOrder = mockDb.state.orders.find((o) => o.id === order.id);
  if (paidOrder) paidOrder.status = 'confirmed';
  for (const r of mockDb.state.inventory_reservations) {
    if (r.order_id === order.id && r.status === 'active') {
      r.status = 'completed';
    }
  }
  mockDb.state.payments.push({
    id: 901,
    order_id: order.id,
    user_id: 2,
    provider: 'razorpay',
    status: 'paid',
    amount: order.total,
    provider_payment_id: 'pay_test_preserved_901',
  });

  // Delete the product permanently
  const delRes = await api(`/products/${prod.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deleted, true);
  assert.equal(mockDb.state.products.some((p) => p.id === prod.id), false);

  // Verify order and historical item snapshot are completely preserved
  const afterOrderRes = await api(`/orders/${order.id}`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(afterOrderRes.status, 200);
  const fetchedOrder = afterOrderRes.body.data;
  assert.equal(fetchedOrder.order_number, order.order_number);
  assert.equal(fetchedOrder.items.length, 1);
  const item = fetchedOrder.items[0];
  assert.equal(item.productId, null);
  assert.equal(item.productName, 'Ordered Royal Tuxedo');
  assert.equal(item.sku, 'MB-ORT-42R');
  assert.equal(item.size, '42R');
  assert.equal(item.quantity, 2);
  assert.equal(Number(item.unitPrice), 19999);
  assert.equal(Number(item.lineTotal), 39998);
  assert.equal(item.productAvailable, false);

  // Verify A4 Invoice PDF & 80mm Thermal Receipt still generate cleanly
  const pdfRes = await api(`/invoices/${encodeURIComponent(order.order_number)}/pdf?type=order`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(pdfRes.status, 200);
  assert.ok(pdfRes.pdfBuffer.subarray(0, 4).toString() === '%PDF');

  const thermalRes = await api(`/invoices/${encodeURIComponent(order.order_number)}/thermal-data?type=order`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(thermalRes.status, 200);
  assert.equal(thermalRes.body.data.items[0].name, 'Ordered Royal Tuxedo');
  assert.equal(thermalRes.body.data.items[0].sku, 'MB-ORT-42R');
  assert.equal(mockDb.state.payments.length, 1);
});

test('Test C: Unauthorized deletion is rejected', async () => {
  const unauth = await api('/products/101', { method: 'DELETE' });
  assert.equal(unauth.status, 401);

  const nonAdmin = await api('/products/101', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(nonAdmin.status, 403);
});

test('Test D: Invalid and nonexistent product IDs return 400 and 404 without mutating state', async () => {
  const beforeCount = mockDb.state.products.length;
  const badId = await api('/products/invalid-id', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(badId.status, 400);

  const zeroId = await api('/products/0', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(zeroId.status, 400);

  const missingId = await api('/products/999999', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(missingId.status, 404);
  assert.equal(mockDb.state.products.length, beforeCount);
});

test('Test E & G: Category protection, cache headers, and Razorpay config regression', async () => {
  // Add a product to category 2 ('Disposable Demo Cat')
  const createRes = await api('/products', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: {
      categoryId: 2,
      name: 'Category Bound Blazer',
      slug: 'category-bound-blazer',
      salePrice: 11999,
      isPurchasable: true,
      isActive: false,
      variants: [{ size: '38R', sku: 'MB-CBB-38R', stockQuantity: 2 }],
    },
  });
  assert.equal(createRes.status, 201);
  const prodId = createRes.body.data.id;

  // Deleting category with inactive product must fail cleanly with 409 (not 500)
  const blockedCatDel = await api('/categories/2', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(blockedCatDel.status, 409);

  // Delete product, then category deletion succeeds
  const prodDel = await api(`/products/${prodId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(prodDel.status, 200);

  const okCatDel = await api('/categories/2', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(okCatDel.status, 200);

  // Categories endpoint uses no-store cache headers
  const catsRes = await api('/categories');
  assert.equal(catsRes.status, 200);
  assert.equal(catsRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');

  // Razorpay config endpoint remains intact
  const rzpCfg = await api('/payments/config');
  assert.equal(rzpCfg.status, 200);
  assert.equal(rzpCfg.body.data.currency, 'INR');
});
