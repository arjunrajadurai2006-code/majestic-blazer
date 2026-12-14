import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

import { pool } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import orderRoutes from '../src/routes/orderRoutes.js';
import paymentRoutes from '../src/routes/paymentRoutes.js';
import * as Order from '../src/models/orderModel.js';
import * as Payment from '../src/models/paymentModel.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const TEST_WEBHOOK_SECRET = 'test_task53_webhook_secret_only';

function createTask53MockDb() {
  let state = {};
  let trace = {};
  let hookConfig = {};
  const lockChains = new Map();
  let seqPoolQueryChain = Promise.resolve();

  function reset() {
    lockChains.clear();
    hookConfig = {
      onAfterOrderLock: null,
      onBeforeAuditInsertFail: null,
      failNextRollback: false,
      delayVerifyAfterOrderLockMs: 0,
      delayCancelAfterOrderLockMs: 0,
    };

    const futureIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();

    state = {
      users: [
        { id: 1, role: 'admin', is_active: true, email: 'admin@test.local', full_name: 'Admin Atelier' },
        { id: 10, role: 'customer', is_active: true, email: 'c1@test.local', full_name: 'Customer One' },
        { id: 20, role: 'customer', is_active: true, email: 'c2@test.local', full_name: 'Customer Two' },
      ],
      products: [
        { id: 10, name: 'Noir Tuxedo', slug: 'noir-tuxedo', base_price: '14999.00', is_active: true },
      ],
      product_variants: [
        { id: 101, product_id: 10, size: '38', color: 'Black', sku: 'NT-38', stock_quantity: 5 },
        { id: 205, product_id: 10, size: '40', color: 'Black', sku: 'NT-40', stock_quantity: 4 },
      ],
      orders: [
        {
          id: 501,
          order_number: 'MB-501',
          user_id: 10,
          subtotal: '14999.00',
          discount_amount: '0.00',
          tax_amount: '0.00',
          shipping_fee: '0.00',
          total: '14999.00',
          status: 'pending',
          tracking_number: null,
          notes: 'Single vent hem',
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 502,
          order_number: 'MB-502',
          user_id: 10,
          subtotal: '29998.00',
          discount_amount: '0.00',
          tax_amount: '0.00',
          shipping_fee: '0.00',
          total: '29998.00',
          status: 'confirmed',
          tracking_number: null,
          notes: 'Confirmed blazer pair',
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 503,
          order_number: 'MB-503',
          user_id: 10,
          subtotal: '14999.00',
          discount_amount: '0.00',
          tax_amount: '0.00',
          shipping_fee: '0.00',
          total: '14999.00',
          status: 'shipped',
          tracking_number: 'TRK-503',
          notes: null,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 504,
          order_number: 'MB-504',
          user_id: 10,
          subtotal: '14999.00',
          discount_amount: '0.00',
          tax_amount: '0.00',
          shipping_fee: '0.00',
          total: '14999.00',
          status: 'delivered',
          tracking_number: 'TRK-504',
          notes: null,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 505,
          order_number: 'MB-505',
          user_id: 10,
          subtotal: '14999.00',
          discount_amount: '0.00',
          tax_amount: '0.00',
          shipping_fee: '0.00',
          total: '14999.00',
          status: 'confirmed',
          tracking_number: null,
          notes: 'Already paid order',
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      order_items: [
        { id: 1, order_id: 501, product_id: 10, variant_id: 101, quantity: 1, unit_price: '14999.00' },
        { id: 2, order_id: 502, product_id: 10, variant_id: 205, quantity: 1, unit_price: '14999.00' },
        { id: 3, order_id: 502, product_id: 10, variant_id: 101, quantity: 1, unit_price: '14999.00' },
        { id: 4, order_id: 503, product_id: 10, variant_id: 101, quantity: 1, unit_price: '14999.00' },
        { id: 5, order_id: 504, product_id: 10, variant_id: 101, quantity: 1, unit_price: '14999.00' },
        { id: 6, order_id: 505, product_id: 10, variant_id: 101, quantity: 2, unit_price: '14999.00' },
      ],
      inventory_reservations: [
        {
          id: 3001,
          reservation_code: 'RES-501-101',
          user_id: 10,
          order_id: 501,
          product_id: 10,
          variant_id: 101,
          quantity: 1,
          status: 'active',
          payment_id: null,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 3002,
          reservation_code: 'RES-502-101',
          user_id: 10,
          order_id: 502,
          product_id: 10,
          variant_id: 101,
          quantity: 1,
          status: 'completed',
          payment_id: 700,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 3003,
          reservation_code: 'RES-502-205',
          user_id: 10,
          order_id: 502,
          product_id: 10,
          variant_id: 205,
          quantity: 1,
          status: 'completed',
          payment_id: 700,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 3004,
          reservation_code: 'RES-503-101',
          user_id: 10,
          order_id: 503,
          product_id: 10,
          variant_id: 101,
          quantity: 1,
          status: 'completed',
          payment_id: 701,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 3005,
          reservation_code: 'RES-504-101',
          user_id: 10,
          order_id: 504,
          product_id: 10,
          variant_id: 101,
          quantity: 1,
          status: 'completed',
          payment_id: 702,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 3006,
          reservation_code: 'RES-505-101',
          user_id: 10,
          order_id: 505,
          product_id: 10,
          variant_id: 101,
          quantity: 2,
          status: 'completed',
          payment_id: 703,
          expires_at: futureIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      payments: [
        {
          id: 700,
          order_id: 502,
          user_id: 10,
          provider: 'razorpay',
          provider_order_id: 'order_rzp_502',
          provider_payment_id: 'pay_rzp_502',
          provider_signature: 'sig_502',
          amount: '29998.00',
          currency: 'INR',
          status: 'paid',
          refund_amount: '0.00',
          refund_status: null,
          created_at: nowIso,
        },
        {
          id: 701,
          order_id: 503,
          user_id: 10,
          provider: 'razorpay',
          provider_order_id: 'order_rzp_503',
          provider_payment_id: 'pay_rzp_503',
          provider_signature: 'sig_503',
          amount: '14999.00',
          currency: 'INR',
          status: 'paid',
          refund_amount: '0.00',
          refund_status: null,
          created_at: nowIso,
        },
        {
          id: 702,
          order_id: 504,
          user_id: 10,
          provider: 'razorpay',
          provider_order_id: 'order_rzp_504',
          provider_payment_id: 'pay_rzp_504',
          provider_signature: 'sig_504',
          amount: '14999.00',
          currency: 'INR',
          status: 'paid',
          refund_amount: '0.00',
          refund_status: null,
          created_at: nowIso,
        },
        {
          id: 703,
          order_id: 505,
          user_id: 10,
          provider: 'razorpay',
          provider_order_id: 'order_rzp_505',
          provider_payment_id: 'pay_rzp_505',
          provider_signature: 'sig_505',
          amount: '14999.00',
          currency: 'INR',
          status: 'paid',
          refund_amount: '0.00',
          refund_status: null,
          created_at: nowIso,
        },
        {
          id: 704,
          order_id: 501,
          user_id: 10,
          provider: 'razorpay',
          provider_order_id: 'order_rzp_501',
          provider_payment_id: null,
          provider_signature: null,
          amount: '14999.00',
          currency: 'INR',
          status: 'created',
          refund_amount: '0.00',
          refund_status: null,
          created_at: nowIso,
        },
      ],
      audit_logs: [],
      seq: { payments: 710, reservations: 3020, audit_logs: 9000 },
    };

    trace = {
      connectCount: 0,
      checkedOut: 0,
      maxCheckedOutAtOnce: 0,
      releasedHealthy: 0,
      releasedEvicted: 0,
      commits: 0,
      rollbacks: 0,
      txCounter: 0,
      locksPerTx: new Map(), // txId -> ['orders:501', 'payments:704', 'product_variants:101', ...]
    };
  }

  reset();

  async function acquireRowLock(txCtx, lockKey) {
    if (!txCtx) return;
    if (txCtx.heldLocks.has(lockKey)) return;

    while (lockChains.has(lockKey)) {
      await lockChains.get(lockKey);
    }

    let releaseFn;
    const waitPromise = new Promise((resolve) => {
      releaseFn = resolve;
    });
    lockChains.set(lockKey, waitPromise);
    txCtx.heldLocks.set(lockKey, () => {
      if (lockChains.get(lockKey) === waitPromise) {
        lockChains.delete(lockKey);
      }
      releaseFn();
    });

    const list = trace.locksPerTx.get(txCtx.txId) || [];
    list.push(lockKey);
    trace.locksPerTx.set(txCtx.txId, list);
  }

  function releaseAllLocks(txCtx) {
    if (!txCtx) return;
    for (const releaseFn of txCtx.heldLocks.values()) {
      releaseFn();
    }
    txCtx.heldLocks.clear();
  }

  async function executeSql(rawSql, params = [], txCtx = null) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN') {
      txCtx.snapshot = structuredClone(state);
      txCtx.mutated = false;
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'COMMIT') {
      trace.commits += 1;
      txCtx.snapshot = null;
      txCtx.mutated = false;
      releaseAllLocks(txCtx);
      return { rows: [], rowCount: 0 };
    }
    if (sql === 'ROLLBACK') {
      if (hookConfig.failNextRollback) {
        hookConfig.failNextRollback = false;
        releaseAllLocks(txCtx);
        throw new Error('rollback_failure: postgres://admin:supersecret@db.internal:5432/defaultdb');
      }
      if (txCtx.mutated && txCtx.snapshot) {
        state = txCtx.snapshot;
      }
      txCtx.snapshot = null;
      txCtx.mutated = false;
      trace.rollbacks += 1;
      releaseAllLocks(txCtx);
      return { rows: [], rowCount: 0 };
    }

    if (txCtx && (sql.startsWith('INSERT ') || sql.startsWith('UPDATE ') || sql.startsWith('DELETE '))) {
      txCtx.mutated = true;
    }

    // Advisory locks for webhook deduplication
    if (sql.startsWith('SELECT pg_try_advisory_xact_lock')) {
      const key = `advisory:${params[0]}`;
      await acquireRowLock(txCtx, key);
      return { rows: [{ acquired: true }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
      const key = `advisory:${params[0]}`;
      await acquireRowLock(txCtx, key);
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }

    // Auth lookup
    if (sql.startsWith('SELECT id, role, is_active FROM users WHERE id = $1')) {
      const rows = state.users.filter((u) => u.id === Number(params[0]));
      return { rows: rows.map((u) => structuredClone(u)), rowCount: rows.length };
    }
    if (sql.startsWith('SELECT role FROM users WHERE id = $1')) {
      const rows = state.users.filter((u) => u.id === Number(params[0])).map((u) => ({ role: u.role }));
      return { rows, rowCount: rows.length };
    }

    // Read-only order lookup (controller verify / webhook ownership / getById / createRazorpayOrder)
    if (sql.startsWith('SELECT user_id, status FROM orders WHERE id = $1')) {
      const rows = state.orders
        .filter((o) => o.id === Number(params[0]))
        .map((o) => ({ user_id: o.user_id, status: o.status }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT * FROM orders WHERE id = $1 LIMIT 1')) {
      const rows = state.orders.filter((o) => o.id === Number(params[0])).map((o) => structuredClone(o));
      return { rows, rowCount: rows.length };
    }

    // Locked orders lookup
    if (sql.startsWith('SELECT * FROM orders WHERE id = $1 FOR UPDATE') || sql.startsWith('SELECT id, status FROM orders WHERE id = $1 FOR UPDATE')) {
      const oid = Number(params[0]);
      await acquireRowLock(txCtx, `orders:${oid}`);
      if (hookConfig.onAfterOrderLock) {
        await hookConfig.onAfterOrderLock({ oid, txCtx, state });
      }
      const rows = state.orders.filter((o) => o.id === oid).map((o) => structuredClone(o));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT * FROM orders WHERE order_number = $1 FOR UPDATE')) {
      const found = state.orders.find((o) => o.order_number === params[0]);
      if (found) await acquireRowLock(txCtx, `orders:${found.id}`);
      const rows = found ? [structuredClone(found)] : [];
      return { rows, rowCount: rows.length };
    }

    // Pre-lookups (non-locking)
    if (sql.startsWith('SELECT * FROM payments WHERE provider_payment_id = $1 LIMIT 1')) {
      const rows = state.payments
        .filter((p) => p.provider_payment_id === params[0])
        .map((p) => structuredClone(p));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT order_id FROM payments WHERE provider_order_id = $1 LIMIT 1')) {
      const rows = state.payments
        .filter((p) => p.provider_order_id === params[0])
        .map((p) => ({ order_id: p.order_id }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT id, order_id FROM payments WHERE id = $1 LIMIT 1')) {
      const rows = state.payments
        .filter((p) => p.id === Number(params[0]))
        .map((p) => ({ id: p.id, order_id: p.order_id }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT id, order_id FROM payments WHERE provider_payment_id = $1 LIMIT 1')) {
      const rows = state.payments
        .filter((p) => p.provider_payment_id === params[0])
        .map((p) => ({ id: p.id, order_id: p.order_id }));
      return { rows, rowCount: rows.length };
    }

    // Locked payments queries
    if (sql.startsWith('SELECT id, order_id, provider, status, amount, refund_status, refund_amount FROM payments WHERE order_id = $1 ORDER BY id ASC FOR UPDATE')) {
      const matched = state.payments
        .filter((p) => p.order_id === Number(params[0]))
        .sort((a, b) => a.id - b.id);
      for (const p of matched) {
        await acquireRowLock(txCtx, `payments:${p.id}`);
      }
      return { rows: matched.map((p) => structuredClone(p)), rowCount: matched.length };
    }
    if (sql.includes("FROM payments WHERE order_id = $1 AND status = 'paid'")) {
      const matched = state.payments
        .filter((p) => p.order_id === Number(params[0]) && p.status === 'paid')
        .sort((a, b) => b.id - a.id);
      for (const p of matched) {
        await acquireRowLock(txCtx, `payments:${p.id}`);
      }
      return { rows: matched.slice(0, 1).map((p) => structuredClone(p)), rowCount: Math.min(1, matched.length) };
    }
    if (sql.includes("FROM payments WHERE order_id = $1 AND provider = 'cod'")) {
      const matched = state.payments
        .filter((p) => p.order_id === Number(params[0]) && p.provider === 'cod')
        .sort((a, b) => b.id - a.id);
      for (const p of matched) {
        await acquireRowLock(txCtx, `payments:${p.id}`);
      }
      return { rows: matched.slice(0, 1).map((p) => structuredClone(p)), rowCount: Math.min(1, matched.length) };
    }
    if (sql.includes("FROM payments WHERE provider_order_id = $1 AND status = 'created'")) {
      const matched = state.payments
        .filter((p) => p.provider_order_id === params[0] && p.status === 'created');
      for (const p of matched) {
        await acquireRowLock(txCtx, `payments:${p.id}`);
      }
      return { rows: matched.map((p) => structuredClone(p)), rowCount: matched.length };
    }
    if (sql.startsWith('SELECT * FROM payments WHERE id = $1 FOR UPDATE')) {
      const matched = state.payments.filter((p) => p.id === Number(params[0]));
      for (const p of matched) await acquireRowLock(txCtx, `payments:${p.id}`);
      return { rows: matched.map((p) => structuredClone(p)), rowCount: matched.length };
    }
    if (sql.startsWith('SELECT * FROM payments WHERE provider_payment_id = $1 FOR UPDATE')) {
      const matched = state.payments.filter((p) => p.provider_payment_id === params[0]);
      for (const p of matched) await acquireRowLock(txCtx, `payments:${p.id}`);
      return { rows: matched.map((p) => structuredClone(p)), rowCount: matched.length };
    }

    // Payments mutations
    if (sql.startsWith('UPDATE payments SET provider_payment_id = COALESCE')) {
      const pid = Number(params[4]);
      const oid = params[5] !== null ? Number(params[5]) : null;
      const target = state.payments.find((p) => p.id === pid && p.status === 'created' && (p.order_id === oid || oid === null));
      if (!target) return { rows: [], rowCount: 0 };
      target.provider_payment_id = params[0] ?? target.provider_payment_id;
      target.provider_signature = params[1] ?? target.provider_signature;
      target.status = params[2];
      target.provider = params[3];
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO payments (')) {
      const id = ++state.seq.payments;
      const row = {
        id,
        order_id: params[0] !== null ? Number(params[0]) : null,
        user_id: params[1] !== null ? Number(params[1]) : null,
        provider: params[2],
        provider_order_id: params[3],
        provider_payment_id: params[4],
        provider_signature: params[5],
        amount: String(Number(params[6] || 0).toFixed(2)),
        currency: params[7] || 'INR',
        status: params[8],
        refund_amount: '0.00',
        refund_status: null,
        created_at: new Date().toISOString(),
      };
      state.payments.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE payments SET refund_status = 'pending' WHERE id = $1")) {
      const target = state.payments.find((p) => p.id === Number(params[0]));
      if (target) target.refund_status = 'pending';
      return { rows: target ? [structuredClone(target)] : [], rowCount: target ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE payments SET refund_amount = $1')) {
      const target = state.payments.find((p) => p.id === Number(params[3]));
      if (!target) return { rows: [], rowCount: 0 };
      target.refund_amount = String(Number(params[0]).toFixed(2));
      target.refund_status = params[1];
      target.status = params[2];
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE payments SET status = 'failed' WHERE order_id = $1 AND provider = 'cod' AND status = 'created'")) {
      const matched = state.payments.filter((p) => p.order_id === Number(params[0]) && p.provider === 'cod' && p.status === 'created');
      for (const p of matched) p.status = 'failed';
      return { rows: [], rowCount: matched.length };
    }
    if (sql.startsWith("UPDATE payments SET status = 'paid' WHERE id = $1 RETURNING *")) {
      const target = state.payments.find((p) => p.id === Number(params[0]));
      if (!target) return { rows: [], rowCount: 0 };
      target.status = 'paid';
      return { rows: [structuredClone(target)], rowCount: 1 };
    }

    // Order items
    if (sql.startsWith('SELECT variant_id, quantity FROM order_items WHERE order_id = $1')) {
      const rows = state.order_items
        .filter((oi) => oi.order_id === Number(params[0]))
        .sort((a, b) => Number(a.variant_id || 0) - Number(b.variant_id || 0))
        .map((oi) => ({ variant_id: oi.variant_id, quantity: oi.quantity }));
      return { rows, rowCount: rows.length };
    }

    // Variants locking & updates
    if (sql.startsWith('SELECT id, product_id, sku, size, stock_quantity FROM product_variants WHERE id = $1 FOR UPDATE')) {
      const vid = Number(params[0]);
      await acquireRowLock(txCtx, `product_variants:${vid}`);
      const rows = state.product_variants.filter((v) => v.id === vid).map((v) => structuredClone(v));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT id FROM product_variants WHERE id = $1 FOR UPDATE')) {
      const vid = Number(params[0]);
      await acquireRowLock(txCtx, `product_variants:${vid}`);
      const rows = state.product_variants.filter((v) => v.id === vid).map((v) => ({ id: v.id }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('UPDATE product_variants SET stock_quantity = stock_quantity + $1 WHERE id = $2')) {
      const target = state.product_variants.find((v) => v.id === Number(params[1]));
      if (!target) return { rows: [], rowCount: 0 };
      target.stock_quantity = Number(target.stock_quantity) + Number(params[0]);
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE product_variants SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND stock_quantity >= $1')) {
      const qty = Number(params[0]);
      const target = state.product_variants.find((v) => v.id === Number(params[1]) && Number(v.stock_quantity) >= qty);
      if (!target) return { rows: [], rowCount: 0 };
      target.stock_quantity = Number(target.stock_quantity) - qty;
      return { rows: [{ id: target.id, stock_quantity: target.stock_quantity }], rowCount: 1 };
    }

    // Reservations queries & updates
    if (sql.startsWith('SELECT id, status, expires_at FROM inventory_reservations WHERE order_id = $1')) {
      const rows = state.inventory_reservations
        .filter((r) => r.order_id === Number(params[0]))
        .map((r) => ({ id: r.id, status: r.status, expires_at: r.expires_at }));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT * FROM inventory_reservations WHERE order_id = $1 ORDER BY variant_id ASC, id ASC FOR UPDATE')) {
      const rows = state.inventory_reservations
        .filter((r) => r.order_id === Number(params[0]))
        .sort((a, b) => a.variant_id - b.variant_id || a.id - b.id);
      for (const r of rows) {
        await acquireRowLock(txCtx, `inventory_reservations:${r.id}`);
      }
      return { rows: rows.map((r) => structuredClone(r)), rowCount: rows.length };
    }
    if (sql.startsWith('SELECT * FROM inventory_reservations WHERE order_id = $1 ORDER BY variant_id ASC, id ASC')) {
      const rows = state.inventory_reservations
        .filter((r) => r.order_id === Number(params[0]))
        .sort((a, b) => a.variant_id - b.variant_id || a.id - b.id)
        .map((r) => structuredClone(r));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith("UPDATE inventory_reservations SET status = 'completed'")) {
      const r = state.inventory_reservations.find(
        (x) => x.id === Number(params[1]) && x.order_id === Number(params[2]) && x.status === 'active'
      );
      if (!r) return { rows: [], rowCount: 0 };
      r.status = 'completed';
      if (params[0] !== null) r.payment_id = Number(params[0]);
      r.updated_at = new Date().toISOString();
      return { rows: [{ id: r.id }], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE inventory_reservations SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE order_id = $2 AND status = 'active'")) {
      const matched = state.inventory_reservations.filter((r) => r.order_id === Number(params[1]) && r.status === 'active');
      for (const r of matched) {
        r.status = params[0];
        r.updated_at = new Date().toISOString();
      }
      return { rows: matched.map((r) => ({ id: r.id, variant_id: r.variant_id, quantity: r.quantity })), rowCount: matched.length };
    }

    // Orders updates
    if (sql.startsWith('UPDATE orders SET status = \'confirmed\'')) {
      const target = state.orders.find((o) => o.id === Number(params[0]));
      if (!target) return { rows: [], rowCount: 0 };
      target.status = 'confirmed';
      target.updated_at = new Date().toISOString();
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE orders SET status = \'refunded\'')) {
      const target = state.orders.find((o) => o.id === Number(params[0]));
      if (!target) return { rows: [], rowCount: 0 };
      target.status = 'refunded';
      target.updated_at = new Date().toISOString();
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE orders SET status = 'cancelled', notes = COALESCE($1, notes)")) {
      const target = state.orders.find((o) => o.id === Number(params[1]));
      if (!target) return { rows: [], rowCount: 0 };
      target.status = 'cancelled';
      if (params[0] !== null) target.notes = params[0];
      target.updated_at = new Date().toISOString();
      return { rows: [structuredClone(target)], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE orders SET status = $1')) {
      const target = state.orders.find((o) => o.id === Number(params[3]));
      if (!target) return { rows: [], rowCount: 0 };
      target.status = params[0];
      if (params[1] !== null) target.tracking_number = params[1];
      if (params[2] !== null) target.notes = params[2];
      target.updated_at = new Date().toISOString();
      return { rows: [structuredClone(target)], rowCount: 1 };
    }

    // Webhook audit lookup & email order lookup
    if (sql.startsWith('SELECT o.*, u.full_name AS customer_name')) {
      return { rows: [], rowCount: 0 };
    }
    if (
      sql.startsWith("SELECT details FROM audit_logs WHERE action = 'WEBHOOK_EVENT_PROCESSED'") ||
      sql.startsWith("SELECT id FROM audit_logs WHERE action = 'WEBHOOK_EVENT_PROCESSED'")
    ) {
      const rows = state.audit_logs.filter(
        (l) => l.action === 'WEBHOOK_EVENT_PROCESSED' && l.entity_id === String(params[0])
      );
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      if (hookConfig.onBeforeAuditInsertFail) {
        const err = hookConfig.onBeforeAuditInsertFail(params[1]);
        if (err) throw err;
      }
      const id = ++state.seq.audit_logs;
      const row = {
        id,
        user_id: params[0],
        action: params[1],
        entity_type: params[2],
        entity_id: params[3],
        details: typeof params[4] === 'string' ? JSON.parse(params[4]) : params[4],
        ip_address: params[5],
      };
      state.audit_logs.push(row);
      return { rows: [{ id }], rowCount: 1 };
    }

    throw new Error(`Unhandled mock SQL in Task 5.3 test: ${sql}`);
  }

  return {
    get state() {
      return state;
    },
    get trace() {
      return trace;
    },
    get hooks() {
      return hookConfig;
    },
    reset,
    query: (sql, params) => {
      const next = seqPoolQueryChain.then(() => executeSql(sql, params, null));
      seqPoolQueryChain = next.catch(() => {});
      return next;
    },
    connect: async () => {
      trace.connectCount += 1;
      trace.checkedOut += 1;
      if (trace.checkedOut > trace.maxCheckedOutAtOnce) {
        trace.maxCheckedOutAtOnce = trace.checkedOut;
      }
      const txId = ++trace.txCounter;
      const txCtx = { txId, heldLocks: new Map(), snapshot: null, released: false };
      return {
        query: (sql, params) => executeSql(sql, params, txCtx),
        release: (err) => {
          if (txCtx.released) {
            throw new Error('Client release called more than once');
          }
          txCtx.released = true;
          releaseAllLocks(txCtx);
          trace.checkedOut -= 1;
          if (err) trace.releasedEvicted += 1;
          else trace.releasedHealthy += 1;
        },
      };
    },
  };
}

function buildTestApp() {
  const app = express();
  app.use(['/api/payments/webhook', '/api/payments/razorpay/webhook'], express.raw({ type: '*/*' }));
  app.use(express.json());
  app.use('/api/orders', orderRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use(errorHandler);
  return app;
}

function makeAuthHeader(userId) {
  const token = jwt.sign({ sub: userId }, env.jwt.secret, { expiresIn: '1h' });
  return `Bearer ${token}`;
}

function signWebhook(bodyString, secret = TEST_WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
}

function signCheckout(orderId, paymentId, secret) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

async function sendRequest(app, { method = 'GET', path: reqPath, headers = {}, body = null, rawBody = null }) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    return await new Promise((resolve, reject) => {
      const payload = rawBody !== null ? rawBody : (body !== null ? JSON.stringify(body) : null);
      const reqHeaders = { ...headers };
      if (payload !== null && !reqHeaders['content-type'] && !reqHeaders['Content-Type']) {
        reqHeaders['Content-Type'] = 'application/json';
      }
      if (payload !== null) {
        reqHeaders['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = text;
          }
          resolve({ status: res.statusCode, body: parsed, text });
        });
      });
      req.on('error', reject);
      if (payload !== null) req.write(payload);
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Task 5.3 — Order Cancellation, Payment State & Refund Integrity', async (t) => {
  const mockDb = createTask53MockDb();
  const originalPoolQuery = pool.query.bind(pool);
  const originalPoolConnect = pool.connect.bind(pool);
  const originalWebhookSecret = env.razorpay.webhookSecret;
  const originalKeySecret = env.razorpay.keySecret;
  const originalKeyId = env.razorpay.keyId;
  const originalEnabled = env.razorpay.enabled;
  const originalMockMode = env.razorpay.mockMode;

  const app = buildTestApp();
  const adminAuth = makeAuthHeader(1);
  const customerAuth = makeAuthHeader(10);
  const otherCustomerAuth = makeAuthHeader(20);

  t.beforeEach(() => {
    mockDb.reset();
    pool.query = mockDb.query;
    pool.connect = mockDb.connect;
    env.razorpay.webhookSecret = TEST_WEBHOOK_SECRET;
    env.razorpay.keySecret = 'test_task53_key_secret_only';
    env.razorpay.keyId = 'rzp_test_task53';
    env.razorpay.enabled = true;
    env.razorpay.mockMode = false;
  });

  t.after(() => {
    pool.query = originalPoolQuery;
    pool.connect = originalPoolConnect;
    env.razorpay.webhookSecret = originalWebhookSecret;
    env.razorpay.keySecret = originalKeySecret;
    env.razorpay.keyId = originalKeyId;
    env.razorpay.enabled = originalEnabled;
    env.razorpay.mockMode = originalMockMode;
  });

  // =========================================================================
  // GROUP A — Cancellation vs Payment Confirmation TOCTOU (HIGH-03A)
  // =========================================================================

  await t.test('A1. Customer cancel wins race against payment verify: order stays cancelled, payment flagged refund pending, stock & reservations never confirmed', async () => {
    const paymentId = 'pay_race_a1';
    const sig = signCheckout('order_rzp_501', paymentId, env.razorpay.keySecret);

    // Hold order lock inside cancel long enough for verify to arrive and wait on orders:501
    let verifyStarted = false;
    let resumeCancel;
    const cancelGate = new Promise((r) => { resumeCancel = r; });

    let lockHits = 0;
    mockDb.hooks.onAfterOrderLock = async ({ oid }) => {
      if (oid === 501) {
        lockHits += 1;
        if (lockHits === 1) {
          // Wait until verify has started and is attempting to confirm, then release lock
          const waitUntil = async () => {
            while (!verifyStarted) {
              await new Promise((r) => setTimeout(r, 5));
            }
          };
          await waitUntil();
          await new Promise((r) => setTimeout(r, 15));
          resumeCancel();
        }
      }
    };

    const cancelPromise = sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Event rescheduled' },
    });

    await new Promise((r) => setTimeout(r, 10));
    verifyStarted = true;
    const verifyPromise = sendRequest(app, {
      method: 'POST',
      path: '/api/payments/verify',
      headers: { Authorization: customerAuth },
      body: {
        orderId: 501,
        provider: 'razorpay',
        razorpayOrderId: 'order_rzp_501',
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      },
    });

    await cancelGate;
    const [cancelRes, verifyRes] = await Promise.all([cancelPromise, verifyPromise]);

    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.status, 'cancelled');
    assert.equal(verifyRes.status, 200);

    const order501 = mockDb.state.orders.find((o) => o.id === 501);
    const pay501 = mockDb.state.payments.find((p) => p.order_id === 501);
    const res501 = mockDb.state.inventory_reservations.find((r) => r.order_id === 501);
    const var101 = mockDb.state.product_variants.find((v) => v.id === 101);

    assert.equal(order501.status, 'cancelled');
    assert.equal(pay501.status, 'paid');
    assert.equal(pay501.refund_status, 'pending');
    assert.equal(res501.status, 'released');
    assert.equal(var101.stock_quantity, 5, 'Physical stock must never be deducted after cancel won');
    assert.ok(mockDb.state.audit_logs.some((l) => l.action === 'ORDER_CANCELLED'));
    assert.ok(mockDb.state.audit_logs.some((l) => l.action === 'PAYMENT_ON_CANCELLED_ORDER'));
  });

  await t.test('A2. Reverse race: payment verify confirms first -> waiting customer cancel re-reads locked status and rejects with HTTP 400 (no restock)', async () => {
    const paymentId = 'pay_race_a2';
    const sig = signCheckout('order_rzp_501', paymentId, env.razorpay.keySecret);

    let cancelStarted = false;
    let lockHits = 0;
    mockDb.hooks.onAfterOrderLock = async ({ oid }) => {
      if (oid === 501) {
        lockHits += 1;
        if (lockHits === 1) {
          while (!cancelStarted) {
            await new Promise((r) => setTimeout(r, 5));
          }
          await new Promise((r) => setTimeout(r, 15));
        }
      }
    };

    const verifyPromise = sendRequest(app, {
      method: 'POST',
      path: '/api/payments/verify',
      headers: { Authorization: customerAuth },
      body: {
        orderId: 501,
        provider: 'razorpay',
        razorpayOrderId: 'order_rzp_501',
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      },
    });

    await new Promise((r) => setTimeout(r, 10));
    cancelStarted = true;
    const cancelPromise = sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Ordered incorrect size' },
    });

    const [verifyRes, cancelRes] = await Promise.all([verifyPromise, cancelPromise]);
    assert.equal(verifyRes.status, 200);
    assert.equal(cancelRes.status, 400);
    assert.match(cancelRes.body.message, /Only pending orders can be cancelled by customers/);

    const order501 = mockDb.state.orders.find((o) => o.id === 501);
    const var101 = mockDb.state.product_variants.find((v) => v.id === 101);
    const res501 = mockDb.state.inventory_reservations.find((r) => r.order_id === 501);

    assert.equal(order501.status, 'confirmed');
    assert.equal(var101.stock_quantity, 4, 'Stock must reflect single confirmed deduction with zero double-restock');
    assert.equal(res501.status, 'completed');
  });

  await t.test('A3. Concurrent customer cancel vs payment.captured webhook: both directions serialize cleanly with zero double deduction or broken state', async () => {
    const rawWebhook = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_race_a3',
      payload: {
        payment: {
          entity: {
            id: 'pay_wh_a3',
            order_id: 'order_rzp_501',
            amount: 1499900,
            currency: 'INR',
          },
        },
      },
    });
    const whSig = signWebhook(rawWebhook);

    let webhookStarted = false;
    let hits = 0;
    mockDb.hooks.onAfterOrderLock = async ({ oid }) => {
      if (oid === 501 && ++hits === 1) {
        while (!webhookStarted) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 10));
      }
    };

    const cancelP = sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Delivery timing no longer suitable' },
    });
    await new Promise((r) => setTimeout(r, 10));
    webhookStarted = true;
    const whP = sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': whSig, 'content-type': 'application/json' },
      rawBody: rawWebhook,
    });

    const [cancelRes, whRes] = await Promise.all([cancelP, whP]);
    assert.equal(cancelRes.status, 200);
    assert.equal(whRes.status, 200);
    assert.equal(mockDb.state.orders.find((o) => o.id === 501).status, 'cancelled');
    assert.equal(mockDb.state.payments.find((p) => p.order_id === 501).refund_status, 'pending');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);
    assert.equal(mockDb.state.inventory_reservations.find((r) => r.order_id === 501).status, 'released');

    // Now test reverse: webhook wins -> cancel rejects 400
    mockDb.reset();
    hits = 0;
    let cStarted = false;
    mockDb.hooks.onAfterOrderLock = async ({ oid }) => {
      if (oid === 501 && ++hits === 1) {
        while (!cStarted) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 10));
      }
    };

    const whP2 = sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': whSig, 'content-type': 'application/json' },
      rawBody: rawWebhook,
    });
    await new Promise((r) => setTimeout(r, 10));
    cStarted = true;
    const cancelP2 = sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Other', explanation: 'Changed mind' },
    });

    const [whRes2, cancelRes2] = await Promise.all([whP2, cancelP2]);
    assert.equal(whRes2.status, 200);
    assert.equal(cancelRes2.status, 400);
    assert.equal(mockDb.state.orders.find((o) => o.id === 501).status, 'confirmed');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 4);
  });

  await t.test('A4. Customer cancel marks uncollected COD payment failed and rejects late COD verify on cancelled order (409)', async () => {
    mockDb.state.payments[4].provider = 'cod';
    mockDb.state.payments[4].status = 'created';

    const cancelRes = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Event rescheduled' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(mockDb.state.payments[4].status, 'failed');
    assert.equal(mockDb.state.payments[4].refund_status, null);

    const lateCodVerify = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/verify',
      headers: { Authorization: customerAuth },
      body: { orderId: 501, provider: 'cod' },
    });
    assert.equal(lateCodVerify.status, 409);
  });

  await t.test('A5. Concurrent customer /cancel requests are idempotent (both 200, single ORDER_CANCELLED log, no duplicate release)', async () => {
    const [r1, r2] = await Promise.all([
      sendRequest(app, {
        method: 'POST',
        path: '/api/orders/501/cancel',
        headers: { Authorization: customerAuth },
        body: { reason: 'Event rescheduled' },
      }),
      sendRequest(app, {
        method: 'POST',
        path: '/api/orders/501/cancel',
        headers: { Authorization: customerAuth },
        body: { reason: 'Event rescheduled' },
      }),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const cancelLogs = mockDb.state.audit_logs.filter((l) => l.action === 'ORDER_CANCELLED' && l.entity_id === '501');
    assert.equal(cancelLogs.length, 1);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);
  });

  await t.test('A6. Cross-customer cancellation returns 403 and missing order returns 404 without mutations', async () => {
    const r403 = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: otherCustomerAuth },
      body: { reason: 'Event rescheduled' },
    });
    assert.equal(r403.status, 403);

    const r404 = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/999999/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Event rescheduled' },
    });
    assert.equal(r404.status, 404);
    assert.equal(mockDb.state.orders.find((o) => o.id === 501).status, 'pending');
  });

  await t.test('A7. Admin confirmed order cancellation restores stock ONCE; repeat cancel does not double-restock', async () => {
    const r1 = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/502/cancel',
      headers: { Authorization: adminAuth },
      body: { notes: 'Atelier cancel' },
    });
    assert.equal(r1.status, 200);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 6);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 205).stock_quantity, 5);

    const r2 = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/502/cancel',
      headers: { Authorization: adminAuth },
      body: { notes: 'Repeat click' },
    });
    assert.equal(r2.status, 200);
    assert.match(r2.body.message, /already cancelled/);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 6);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 205).stock_quantity, 5);
  });

  await t.test('A8. Shipped order cancellation withholds stock unless restock=true', async () => {
    await sendRequest(app, {
      method: 'PATCH',
      path: '/api/orders/503/status',
      headers: { Authorization: adminAuth },
      body: { status: 'cancelled' },
    });
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);

    // Now test shipped cancel WITH restock=true on another order
    mockDb.reset();
    await sendRequest(app, {
      method: 'PATCH',
      path: '/api/orders/503/status',
      headers: { Authorization: adminAuth },
      body: { status: 'cancelled', restock: true },
    });
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 6);
  });

  await t.test('A9. Delayed payment.failed webhook arriving on cancelled order records failed without refund_status=pending', async () => {
    await Order.cancel(501, { actorId: 10, actorRole: 'customer', reason: 'Event rescheduled' });
    const rawFailed = JSON.stringify({
      event: 'payment.failed',
      id: 'evt_fail_after_cancel',
      payload: {
        payment: {
          entity: { id: 'pay_failed_a9', order_id: 'order_rzp_501' },
        },
      },
    });
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawFailed), 'content-type': 'application/json' },
      rawBody: rawFailed,
    });
    assert.equal(res.status, 200);
    const p = mockDb.state.payments.find((x) => x.order_id === 501);
    assert.equal(p.status, 'failed');
    assert.equal(p.refund_status, null, 'Failed payment on cancelled order must NOT be flagged refund pending');
    assert.equal(mockDb.state.orders.find((o) => o.id === 501).status, 'cancelled');
  });

  await t.test('A10. createRazorpayOrder rejects cancelled/confirmed/delivered orders; COD verify requires orderId', async () => {
    await Order.cancel(501, { actorId: 10, actorRole: 'customer', reason: 'Event rescheduled' });
    const rCancel = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/create-order',
      headers: { Authorization: customerAuth },
      body: { orderId: 501 },
    });
    assert.equal(rCancel.status, 400);

    const rConfirmed = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/create-order',
      headers: { Authorization: customerAuth },
      body: { orderId: 502 },
    });
    assert.equal(rConfirmed.status, 400);

    const rCodMissing = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/verify',
      headers: { Authorization: customerAuth },
      body: { provider: 'cod' },
    });
    assert.equal(rCodMissing.status, 400);
  });

  await t.test('A11. confirmCodPayment locks orders->payments and blocks COD collection on cancelled order (409)', async () => {
    mockDb.state.payments[4].provider = 'cod';
    mockDb.state.payments[4].status = 'created';
    mockDb.state.orders[0].status = 'cancelled';

    await assert.rejects(
      () => Payment.confirmCodPayment({ paymentId: 704, actorId: 1, actorRole: 'admin' }),
      (err) => err.statusCode === 409 && /cancelled/.test(err.message)
    );

    const locks = Array.from(mockDb.trace.locksPerTx.values()).pop();
    assert.equal(locks[0], 'orders:501');
    assert.ok(!locks.some((l) => l.startsWith('payments:')));
  });

  await t.test('A12. Customer cancellation preserves fresh locked fitting notes and rejects invalid reason with 400', async () => {
    const badRes = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Not in allowlist' },
    });
    assert.equal(badRes.status, 400);

    const okRes = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Other', explanation: 'Need bespoke tailoring' },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.data.notes, 'Cancelled: Other - Need bespoke tailoring | Original fitting notes: Single vent hem');
  });

  // =========================================================================
  // GROUP B — Direct PATCH /api/orders/:id/status -> refunded Blocked (HIGH-03B)
  // =========================================================================

  await t.test('B13. PATCH /api/orders/:id/status -> refunded rejected with 400 from all active/terminal order states', async () => {
    for (const orderId of [501, 502, 503, 504]) {
      const res = await sendRequest(app, {
        method: 'PATCH',
        path: `/api/orders/${orderId}/status`,
        headers: { Authorization: adminAuth },
        body: { status: 'refunded' },
      });
      assert.equal(res.status, 400, `Expected 400 when setting order ${orderId} to refunded`);
      assert.match(res.body.message, /cannot be marked "refunded" directly/i);
    }
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);
  });

  await t.test('B14. Model-level bypass Order.updateStatus(id, { status: refunded }) also rejects with 400', async () => {
    await assert.rejects(
      () => Order.updateStatus(504, { status: 'refunded', actorId: 1, actorRole: 'admin' }),
      (err) => err.statusCode === 400 && /cannot be marked "refunded" directly/i.test(err.message)
    );
    assert.equal(mockDb.state.orders.find((o) => o.id === 504).status, 'delivered');
  });

  await t.test('B15. Customer calling PATCH /api/orders/:id/status is rejected with 403', async () => {
    const res = await sendRequest(app, {
      method: 'PATCH',
      path: '/api/orders/502/status',
      headers: { Authorization: customerAuth },
      body: { status: 'delivered' },
    });
    assert.equal(res.status, 403);
  });

  await t.test('B16. Admin Orders UI removes refunded option from manual fulfillment transition map', async () => {
    const uiPath = path.resolve(process.cwd(), '../admin/src/pages/Orders.jsx');
    const fallbackPath = path.resolve(process.cwd(), 'admin/src/pages/Orders.jsx');
    const actualPath = fs.existsSync(fallbackPath) ? fallbackPath : uiPath;
    const src = fs.readFileSync(actualPath, 'utf8');
    const match = src.match(/const PERMITTED_STATUS_TRANSITIONS = \{([\s\S]*?)\};/);
    assert.ok(match, 'PERMITTED_STATUS_TRANSITIONS must exist in admin/src/pages/Orders.jsx');
    const block = match[1];
    assert.ok(!block.match(/confirmed:[^\n]*refunded/), 'confirmed must not transition directly to refunded in UI');
    assert.ok(!block.match(/shipped:[^\n]*refunded/), 'shipped must not transition directly to refunded in UI');
    assert.ok(!block.match(/delivered:[^\n]*refunded/), 'delivered must not transition directly to refunded in UI');
  });

  await t.test('B17. Normal fulfillment flow confirmed -> shipped -> delivered remains intact', async () => {
    const sRes = await sendRequest(app, {
      method: 'PATCH',
      path: '/api/orders/502/status',
      headers: { Authorization: adminAuth },
      body: { status: 'shipped', trackingNumber: 'BLR-999' },
    });
    assert.equal(sRes.status, 200);
    assert.equal(sRes.body.data.status, 'shipped');

    const dRes = await sendRequest(app, {
      method: 'PATCH',
      path: '/api/orders/502/status',
      headers: { Authorization: adminAuth },
      body: { status: 'delivered' },
    });
    assert.equal(dRes.status, 200);
    assert.equal(dRes.body.data.status, 'delivered');
  });

  // =========================================================================
  // GROUP C — Refund Workflow & State Machine (HIGH-03B)
  // =========================================================================

  await t.test('C18 & C19. Admin HTTP /refund ignores spoofed isGatewayConfirmed/refundStatus and marks only pending', async () => {
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: {
        refundAmount: 14999,
        orderId: 505,
        reason: 'Customer return',
        isGatewayConfirmed: true,
        refundStatus: 'processed',
      },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'paid', 'HTTP admin refund must never directly set status=refunded');
    assert.equal(res.body.data.refund_status, 'pending', 'HTTP admin refund must always stage refund_status=pending');
    assert.equal(mockDb.state.orders.find((o) => o.id === 505).status, 'confirmed');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);
  });

  await t.test('C20. Invalid refund states, negative/oversized amounts, wrong orderId, 404, and 403 rejected', async () => {
    const r403 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: customerAuth },
      body: { refundAmount: 100 },
    });
    assert.equal(r403.status, 403);

    const rCreated = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/704/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 100 },
    });
    assert.equal(rCreated.status, 400);

    const rOver = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 15000 },
    });
    assert.equal(rOver.status, 400);

    const rMismatch = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 100, orderId: 502 },
    });
    assert.equal(rMismatch.status, 400);

    const r404 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/999999/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 100 },
    });
    assert.equal(r404.status, 404);
  });

  await t.test('C21. Pending refund idempotent on same amount and rejects conflicting pending amount (409)', async () => {
    const r1 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 14999 },
    });
    assert.equal(r1.status, 200);

    const rSame = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 14999 },
    });
    assert.equal(rSame.status, 200);
    assert.equal(mockDb.state.audit_logs.filter((l) => l.action === 'REFUND_REQUESTED').length, 1);

    const rDiff = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 5000 },
    });
    assert.equal(rDiff.status, 409);
  });

  await t.test('C22. refund.failed webhook marks refund_status=failed without touching order/stock, and retry -> processed works', async () => {
    await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 14999 },
    });

    const rawFail = JSON.stringify({
      event: 'refund.failed',
      id: 'evt_ref_fail_1',
      payload: { refund: { entity: { payment_id: 'pay_rzp_505', amount: 1499900 } } },
    });
    const fRes = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawFail), 'content-type': 'application/json' },
      rawBody: rawFail,
    });
    assert.equal(fRes.status, 200);
    assert.equal(mockDb.state.payments.find((p) => p.id === 703).status, 'paid');
    assert.equal(mockDb.state.payments.find((p) => p.id === 703).refund_status, 'failed');
    assert.equal(mockDb.state.orders.find((o) => o.id === 505).status, 'confirmed');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);

    // Retry admin refund initiation, then process webhook
    const retryRes = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 14999 },
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.data.refund_status, 'pending');
  });

  await t.test('C23. Full refund.processed webhook updates payment -> refunded, order confirmed -> refunded, and restocks ONCE', async () => {
    const rawProc = JSON.stringify({
      event: 'refund.processed',
      id: 'evt_ref_ok_505',
      payload: { refund: { entity: { payment_id: 'pay_rzp_505', amount: 1499900 } } },
    });
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawProc), 'content-type': 'application/json' },
      rawBody: rawProc,
    });
    assert.equal(res.status, 200);

    const p = mockDb.state.payments.find((x) => x.id === 703);
    const o = mockDb.state.orders.find((x) => x.id === 505);
    const v = mockDb.state.product_variants.find((x) => x.id === 101);
    assert.equal(p.status, 'refunded');
    assert.equal(p.refund_status, 'processed');
    assert.equal(o.status, 'refunded');
    assert.equal(v.stock_quantity, 7, 'Confirmed order 505 had quantity 2 -> 5 + 2 = 7 restored once');
    assert.ok(mockDb.state.audit_logs.some((l) => l.action === 'ORDER_REFUNDED' && l.entity_id === '505'));
    assert.ok(mockDb.state.audit_logs.some((l) => l.action === 'REFUND_PROCESSED' && l.entity_id === '703'));
  });

  await t.test('C24. Full refund on already-cancelled order NEVER double-restocks and preserves order.status=cancelled', async () => {
    // 1. Admin cancels confirmed paid order 505 -> stock increases from 5 to 7 ONCE
    await Order.updateStatus(505, { status: 'cancelled', actorId: 1, actorRole: 'admin' });
    assert.equal(mockDb.state.orders.find((o) => o.id === 505).status, 'cancelled');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 7);

    // 2. Full refund processed via webhook -> payment becomes refunded, order stays cancelled, NO second restock
    const rawProc = JSON.stringify({
      event: 'refund.processed',
      id: 'evt_ref_cancelled_505',
      payload: { refund: { entity: { payment_id: 'pay_rzp_505', amount: 1499900 } } },
    });
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawProc), 'content-type': 'application/json' },
      rawBody: rawProc,
    });
    assert.equal(res.status, 200);
    assert.equal(mockDb.state.payments.find((p) => p.id === 703).status, 'refunded');
    assert.equal(mockDb.state.orders.find((o) => o.id === 505).status, 'cancelled');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 7, 'Must NOT double-restock already-cancelled order');
  });

  await t.test('C25. Full refund on delivered order transitions order -> refunded; restock occurs ONLY when restock=true', async () => {
    await Payment.recordRefund(702, {
      refundAmount: 14999,
      refundStatus: 'processed',
      isGatewayConfirmed: true,
      actorRole: 'webhook',
    });
    assert.equal(mockDb.state.orders.find((o) => o.id === 504).status, 'refunded');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5, 'Stock withheld without return inspection');

    await Payment.recordRefund(701, {
      refundAmount: 14999,
      refundStatus: 'processed',
      isGatewayConfirmed: true,
      restock: true,
      actorRole: 'webhook',
    });
    assert.equal(mockDb.state.orders.find((o) => o.id === 503).status, 'refunded');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 6, 'Inspected shipped return restocked once');
  });

  await t.test('C26. Partial refund.processed keeps payment paid and order confirmed without full restock', async () => {
    const rawPartial = JSON.stringify({
      event: 'refund.processed',
      id: 'evt_partial_505',
      payload: { refund: { entity: { payment_id: 'pay_rzp_505', amount: 500000 } } },
    });
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawPartial), 'content-type': 'application/json' },
      rawBody: rawPartial,
    });
    assert.equal(res.status, 200);
    const p = mockDb.state.payments.find((x) => x.id === 703);
    assert.equal(p.status, 'paid');
    assert.equal(p.refund_status, 'processed');
    assert.equal(Number(p.refund_amount), 5000);
    assert.equal(mockDb.state.orders.find((o) => o.id === 505).status, 'confirmed');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 5);
  });

  await t.test('C27. Duplicate refund.processed webhook is idempotent and cannot revert or double-refund terminal payment', async () => {
    const payload = {
      event: 'refund.processed',
      id: 'evt_dup_1',
      payload: { refund: { entity: { payment_id: 'pay_rzp_505', amount: 1499900 } } },
    };
    const raw1 = JSON.stringify(payload);
    await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(raw1), 'content-type': 'application/json' },
      rawBody: raw1,
    });

    // Different event ID delivering same refund.processed -> model idempotency check
    const raw2 = JSON.stringify({ ...payload, id: 'evt_dup_2' });
    const res2 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(raw2), 'content-type': 'application/json' },
      rawBody: raw2,
    });
    assert.equal(res2.status, 200);
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 7);
    assert.equal(mockDb.state.audit_logs.filter((l) => l.action === 'ORDER_REFUNDED').length, 1);

    // Attempting to regress refunded payment via HTTP or webhook failed must reject 409
    const revertAdmin = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/703/refund',
      headers: { Authorization: adminAuth },
      body: { refundAmount: 14999 },
    });
    assert.equal(revertAdmin.status, 409);

    await assert.rejects(
      () => Payment.recordRefund(703, { refundAmount: 14999, refundStatus: 'failed', isGatewayConfirmed: true }),
      (err) => err.statusCode === 409
    );
  });

  // =========================================================================
  // GROUP D — Lock Ordering, Concurrency & Single-Connection Transactions
  // =========================================================================

  await t.test('D28 & D29. Canonical lock acquisition order (orders -> payments -> product_variants ASC -> inventory_reservations ASC) holds across cancel, payment, and refund', async () => {
    await Order.cancel(502, { actorId: 1, actorRole: 'admin', notes: 'Lock order check' });
    const cancelLocks = Array.from(mockDb.trace.locksPerTx.values()).pop();
    assert.deepEqual(cancelLocks, [
      'orders:502',
      'payments:700',
      'product_variants:101',
      'product_variants:205',
      'inventory_reservations:3002',
      'inventory_reservations:3003',
    ]);

    mockDb.reset();
    await Payment.recordPayment({
      orderId: 501,
      userId: 10,
      provider: 'razorpay',
      providerOrderId: 'order_rzp_501',
      providerPaymentId: 'pay_lock_501',
      amount: 14999,
      status: 'paid',
    });
    const payLocks = Array.from(mockDb.trace.locksPerTx.values()).pop();
    assert.deepEqual(payLocks, [
      'orders:501',
      'payments:704',
      'product_variants:101',
      'inventory_reservations:3001',
    ]);

    mockDb.reset();
    await Payment.recordRefund(700, {
      refundAmount: 29998,
      refundStatus: 'processed',
      isGatewayConfirmed: true,
    });
    const refLocks = Array.from(mockDb.trace.locksPerTx.values()).pop();
    assert.deepEqual(refLocks, [
      'orders:502',
      'payments:700',
      'product_variants:101',
      'product_variants:205',
      'inventory_reservations:3002',
      'inventory_reservations:3003',
    ]);
  });

  await t.test('D30. Concurrent admin Order.cancel + Payment.recordRefund race on order 502 serializes cleanly without deadlock or double restock', async () => {
    const [cancelOutcome, refundOutcome] = await Promise.allSettled([
      Order.cancel(502, { actorId: 1, actorRole: 'admin', reason: 'Event rescheduled' }),
      Payment.recordRefund(700, {
        refundAmount: 29998,
        refundStatus: 'processed',
        isGatewayConfirmed: true,
        actorRole: 'webhook',
      }),
    ]);

    assert.equal(cancelOutcome.status, 'fulfilled');
    assert.equal(refundOutcome.status, 'fulfilled');
    assert.equal(mockDb.state.payments.find((p) => p.id === 700).status, 'refunded');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 101).stock_quantity, 6, 'Restocked exactly once');
    assert.equal(mockDb.state.product_variants.find((v) => v.id === 205).stock_quantity, 5, 'Restocked exactly once');
    assert.equal(mockDb.trace.checkedOut, 0);
  });

  await t.test('D31. Webhook executes payment.captured & refund.processed inside a single pooled connection (no nested connection)', async () => {
    const rawCap = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_single_conn_cap',
      payload: { payment: { entity: { id: 'pay_single_1', order_id: 'order_rzp_501', amount: 1499900, currency: 'INR' } } },
    });
    const r1 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawCap), 'content-type': 'application/json' },
      rawBody: rawCap,
    });
    assert.equal(r1.status, 200);
    assert.equal(mockDb.trace.maxCheckedOutAtOnce, 1, 'Webhook must NOT open nested pool.connect()');
    assert.equal(mockDb.trace.checkedOut, 0);

    const rawRef = JSON.stringify({
      event: 'refund.processed',
      id: 'evt_single_conn_ref',
      payload: { refund: { entity: { payment_id: 'pay_single_1', amount: 1499900 } } },
    });
    const r2 = await sendRequest(app, {
      method: 'POST',
      path: '/api/payments/webhook',
      headers: { 'x-razorpay-signature': signWebhook(rawRef), 'content-type': 'application/json' },
      rawBody: rawRef,
    });
    assert.equal(r2.status, 200);
    assert.equal(mockDb.trace.maxCheckedOutAtOnce, 1, 'Refund webhook must share the single webhook transaction connection');
    assert.equal(mockDb.trace.checkedOut, 0);
  });

  await t.test('D32. Rollback failure preserves root error, redacts DSNs, evicts tainted client, and leaves zero partial writes', async () => {
    mockDb.hooks.onBeforeAuditInsertFail = (action) => {
      if (action === 'WEBHOOK_EVENT_PROCESSED') {
        return new Error('simulated_mid_webhook_failure');
      }
      return null;
    };
    mockDb.hooks.failNextRollback = true;

    const logs = [];
    const origErr = console.error;
    console.error = (...args) => logs.push(args.map(String).join(' '));
    try {
      const rawCap = JSON.stringify({
        event: 'payment.captured',
        id: 'evt_rollback_fail',
        payload: { payment: { entity: { id: 'pay_rb_1', order_id: 'order_rzp_501', amount: 1499900, currency: 'INR' } } },
      });
      const res = await sendRequest(app, {
        method: 'POST',
        path: '/api/payments/webhook',
        headers: { 'x-razorpay-signature': signWebhook(rawCap), 'content-type': 'application/json' },
        rawBody: rawCap,
      });
      assert.equal(res.status, 500);
    } finally {
      console.error = origErr;
    }

    assert.equal(mockDb.trace.releasedEvicted, 1);
    assert.equal(mockDb.trace.checkedOut, 0);
    const joinedLogs = logs.join('\n');
    assert.match(joinedLogs, /\[REDACTED_DSN\]/);
    assert.ok(!joinedLogs.includes('supersecret'));
  });

  // =========================================================================
  // GROUP E — Preserved Invariants
  // =========================================================================

  await t.test('E33. Pending order with unexpectedly completed reservation cannot be cancelled into inconsistent state (409)', async () => {
    mockDb.state.inventory_reservations[0].status = 'completed';
    const res = await sendRequest(app, {
      method: 'POST',
      path: '/api/orders/501/cancel',
      headers: { Authorization: customerAuth },
      body: { reason: 'Event rescheduled' },
    });
    assert.equal(res.status, 409);
    assert.equal(mockDb.state.orders.find((o) => o.id === 501).status, 'pending');
  });
});
