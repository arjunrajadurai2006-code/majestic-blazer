/**
 * Majestic Blazer — Task 1 Live PostgreSQL Integration Test Suite
 * Tests A through F against a real PostgreSQL instance and cleans up all
 * disposable test fixtures in finally{}.
 */
import http from 'node:http';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { pool, testConnection } from '../src/config/db.js';
import { env } from '../src/config/env.js';

async function runLiveTests() {
  const dbInfo = await testConnection();
  console.log(`Connected to live PostgreSQL DB: ${dbInfo.db}`);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}/api`;

  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdOrderIds = [];
  const createdUserIds = [];

  const apiReq = async (path, options = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    return { status: res.status, ok: res.ok, headers: res.headers, body };
  };

  try {
    const stamp = Date.now();
    const passHash = await bcrypt.hash('TestPass2026!', 10);

    // Create disposable admin & customer users
    const { rows: [adminUser] } = await pool.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
       VALUES ($1, $2, '9999999991', $3, 'admin', true) RETURNING id, role`,
      [`Task1 Admin ${stamp}`, `task1_admin_${stamp}@example.com`, passHash]
    );
    createdUserIds.push(adminUser.id);

    const { rows: [custUser] } = await pool.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
       VALUES ($1, $2, '9999999992', $3, 'customer', true) RETURNING id, role`,
      [`Task1 Customer ${stamp}`, `task1_cust_${stamp}@example.com`, passHash]
    );
    createdUserIds.push(custUser.id);

    const adminToken = jwt.sign({ sub: adminUser.id, role: 'admin' }, env.jwt.secret, { expiresIn: '1h' });
    const customerToken = jwt.sign({ sub: custUser.id, role: 'customer' }, env.jwt.secret, { expiresIn: '1h' });

    // Disposable category
    const catRes = await apiReq('/categories', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        name: `Task1 Test Cat ${stamp}`,
        slug: `task1-test-cat-${stamp}`,
        description: 'Disposable test category',
      },
    });
    assert.equal(catRes.status, 201);
    const categoryId = catRes.body.data.id;
    createdCategoryIds.push(categoryId);

    // TEST A: Delete an unused product
    const unusedProdRes = await apiReq('/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        categoryId,
        name: `Task1 Unused Blazer ${stamp}`,
        slug: `task1-unused-${stamp}`,
        salePrice: 12999,
        originalPrice: 15999,
        isPurchasable: true,
        isActive: true,
        variants: [{ size: '40R', sku: `MB-T1U-${stamp}`, stockQuantity: 4 }],
      },
    });
    assert.equal(unusedProdRes.status, 201);
    const unusedProd = unusedProdRes.body.data;
    createdProductIds.push(unusedProd.id);

    const delUnused = await apiReq(`/products/${unusedProd.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delUnused.status, 200);
    assert.equal(delUnused.body.deleted, true);

    const { rows: checkUnusedDb } = await pool.query('SELECT id FROM products WHERE id = $1', [unusedProd.id]);
    assert.equal(checkUnusedDb.length, 0);
    const getUnusedSlug = await apiReq(`/products/${unusedProd.slug}`);
    assert.equal(getUnusedSlug.status, 404);
    console.log('PASS Test A — Unused product permanently deleted');

    // TEST B: Delete a previously ordered product & preserve order + invoice
    const orderedProdRes = await apiReq('/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        categoryId,
        name: `Task1 Ordered Blazer ${stamp}`,
        slug: `task1-ordered-${stamp}`,
        salePrice: 17500,
        originalPrice: 21000,
        isPurchasable: true,
        isActive: true,
        variants: [{ size: '42R', sku: `MB-T1O-${stamp}`, stockQuantity: 5 }],
      },
    });
    assert.equal(orderedProdRes.status, 201);
    const orderedProd = orderedProdRes.body.data;
    createdProductIds.push(orderedProd.id);
    const orderedVariant = orderedProd.variants[0];

    const orderRes = await apiReq('/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${customerToken}` },
      body: {
        items: [{ variantId: orderedVariant.id, quantity: 2 }],
        deliveryType: 'pickup',
        discount: 500,
        tax: 0,
      },
    });
    assert.equal(orderRes.status, 201);
    const order = orderRes.body.data;
    createdOrderIds.push(order.id);

    const beforeOrderRes = await apiReq(`/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(beforeOrderRes.status, 200);
    const origItem = beforeOrderRes.body.data.items[0];

    const delOrdered = await apiReq(`/products/${orderedProd.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delOrdered.status, 200);
    assert.equal(delOrdered.body.deleted, true);

    const { rows: checkOrderedDb } = await pool.query('SELECT id FROM products WHERE id = $1', [orderedProd.id]);
    assert.equal(checkOrderedDb.length, 0);

    const afterOrderRes = await apiReq(`/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(afterOrderRes.status, 200);
    const afterItem = afterOrderRes.body.data.items[0];
    assert.equal(afterItem.productId, null);
    assert.equal(afterItem.productName, origItem.productName);
    assert.equal(afterItem.sku, origItem.sku);
    assert.equal(afterItem.size, origItem.size);
    assert.equal(afterItem.quantity, origItem.quantity);
    assert.equal(Number(afterItem.unitPrice), Number(origItem.unitPrice));

    const invPdf = await fetch(`${baseUrl}/invoices/${encodeURIComponent(order.order_number)}/pdf?type=order`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(invPdf.status, 200);
    assert.ok(invPdf.headers.get('content-type')?.includes('application/pdf'));
    console.log('PASS Test B — Ordered product deleted while preserving order & invoice');

    // TEST C: Unauthorized deletion
    const unauthDel = await apiReq(`/products/${orderedProd.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(unauthDel.status, 403);
    console.log('PASS Test C — Unauthorized deletion rejected (403)');

    // TEST D: Invalid & nonexistent product IDs
    const badIdDel = await apiReq('/products/not-a-number', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badIdDel.status, 400);

    const missingIdDel = await apiReq('/products/999999999', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(missingIdDel.status, 404);
    console.log('PASS Test D — Invalid (400) & nonexistent (404) product IDs handled cleanly');

    // TEST E: Category delete works after products removed
    const delCat = await apiReq(`/categories/${categoryId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delCat.status, 200);
    console.log('PASS Test E — Empty disposable category removed cleanly');
  } finally {
    if (createdOrderIds.length) {
      await pool.query('DELETE FROM invoices WHERE order_id = ANY($1::int[])', [createdOrderIds]).catch(() => {});
      await pool.query('DELETE FROM payments WHERE order_id = ANY($1::int[])', [createdOrderIds]).catch(() => {});
      await pool.query('DELETE FROM orders WHERE id = ANY($1::int[])', [createdOrderIds]).catch(() => {});
    }
    if (createdProductIds.length) {
      await pool.query('DELETE FROM products WHERE id = ANY($1::int[])', [createdProductIds]).catch(() => {});
    }
    if (createdCategoryIds.length) {
      await pool.query('DELETE FROM categories WHERE id = ANY($1::int[])', [createdCategoryIds]).catch(() => {});
    }
    if (createdUserIds.length) {
      await pool.query('DELETE FROM audit_logs WHERE user_id = ANY($1::int[])', [createdUserIds]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [createdUserIds]).catch(() => {});
    }
    server.close();
    await pool.end();
  }
}

runLiveTests().catch((err) => {
  console.error('Task 1 Live Integration Test failed:', err.message);
  process.exit(1);
});
