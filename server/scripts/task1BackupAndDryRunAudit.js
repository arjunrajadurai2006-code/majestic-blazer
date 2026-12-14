/**
 * Majestic Blazer — Task 1 Read-Only Database Backup & Dry-Run Demo Audit Utility
 *
 * Strictly non-destructive:
 *  1. Verifies DB connectivity and reports environment type (never prints credentials).
 *  2. Runs inside a PostgreSQL REPEATABLE READ, READ ONLY transaction for a consistent
 *     point-in-time snapshot across all tables, sequences, and constraint metadata.
 *  3. Exports a verified JSON snapshot to database/backups/ with SHA-256 verification.
 *  4. Produces a dry-run demo/test record classification report (NO DELETEs executed).
 *
 * Note: JSON export is a data+metadata snapshot only and does NOT replace pg_dump
 *       for full-fidelity production DDL/sequence/trigger restoration.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pool, testConnection } from '../src/config/db.js';
import { env } from '../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKUP_DIR = path.resolve(__dirname, '../../database/backups');

const KNOWN_DEMO_USER_EMAILS = [
  'customer.demo@majesticblazer.com',
  'admin.demo@majesticblazer.com',
];

const KNOWN_DEMO_ORDER_NUMBERS = [
  'MB-ORD-2026-8801',
  'MB-ORD-2026-8842',
  'MB-ORD-2026-8890',
];

const KNOWN_DEMO_INVOICE_NUMBERS = [
  'INV-2026-8801',
  'INV-2026-8842',
  'INV-2026-8890',
  'INV-RNT-2026-3011',
  'INV-RNT-2026-3045',
];

function checkPgDumpAvailable() {
  try {
    execFileSync('which', ['pg_dump'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function runBackupAndDryRun() {
  const dbInfo = await testConnection();
  const isRemoteCloud = Boolean(
    (env.db.host && env.db.host.includes('aivencloud.com')) ||
    (env.db.connectionString && env.db.connectionString.includes('aivencloud.com'))
  );
  const pgDumpAvailable = checkPgDumpAvailable();

  console.log('=== 1. DATABASE ENVIRONMENT ===');
  console.log(JSON.stringify({
    nodeEnv: env.nodeEnv,
    database: dbInfo.db,
    isRemoteCloud,
    sslEnabled: Boolean(env.db.ssl),
    pgVersion: dbInfo.version.split(' ').slice(0, 2).join(' '),
    pgDumpAvailable,
  }, null, 2));

  if (!pgDumpAvailable) {
    console.warn('WARNING: pg_dump is not installed. JSON backup preserves table rows, sequences, and constraint metadata, but does NOT preserve full DDL/triggers/enums for native pg_restore.');
  }

  const client = await pool.connect();
  try {
    // Enforce point-in-time consistent, database-enforced READ ONLY snapshot
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    // 2. Discover all public base tables, sequences, and foreign keys
    const { rows: tableRows } = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    const { rows: sequenceRows } = await client.query(`
      SELECT schemaname, sequencename, last_value
      FROM pg_sequences
      WHERE schemaname = 'public'
      ORDER BY sequencename
    `);

    const { rows: fkRows } = await client.query(`
      SELECT
        tc.table_name AS source_table,
        kcu.column_name AS source_column,
        ccu.table_name AS target_table,
        ccu.column_name AS target_column,
        rc.delete_rule,
        tc.constraint_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.referential_constraints rc
        ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
      ORDER BY tc.table_name, kcu.column_name
    `);

    const backupPayload = {
      createdAt: new Date().toISOString(),
      database: dbInfo.db,
      nodeEnv: env.nodeEnv,
      formatWarning: 'JSON data+metadata snapshot; use pg_dump -Fc for full DDL/trigger/enum production restore.',
      sequences: sequenceRows,
      foreignKeys: fkRows,
      tables: {},
    };

    const tableCounts = {};
    for (const { table_name: tableName } of tableRows) {
      const { rows } = await client.query(`SELECT * FROM "${tableName}"`);
      backupPayload.tables[tableName] = rows;
      tableCounts[tableName] = rows.length;
    }

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(BACKUP_DIR, `majestic-blazer-backup-${stamp}.json`);
    const serialized = JSON.stringify(backupPayload, null, 2);
    const expectedSha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
    fs.writeFileSync(backupPath, serialized, 'utf8');

    // Verify backup exists, checksum matches, and row counts match
    const readBackRaw = fs.readFileSync(backupPath, 'utf8');
    const actualSha256 = crypto.createHash('sha256').update(readBackRaw, 'utf8').digest('hex');
    if (actualSha256 !== expectedSha256) {
      throw new Error('Backup verification failed: SHA-256 checksum mismatch.');
    }
    const parsed = JSON.parse(readBackRaw);
    const verified = Object.entries(tableCounts).every(
      ([tbl, count]) => Array.isArray(parsed.tables?.[tbl]) && parsed.tables[tbl].length === count
    );
    if (!verified) {
      throw new Error('Backup verification failed: row counts do not match exported JSON.');
    }

    console.log('\n=== 2. BACKUP VERIFICATION ===');
    console.log(`Backup written and verified: ${backupPath}`);
    console.log(`Backup SHA-256: ${actualSha256}`);
    console.log('Table row counts:', tableCounts);

    // 3. Dry-run classification (read-only within same snapshot)
    const { rows: demoUsers } = await client.query(
      `SELECT id, full_name, email, role, created_at
       FROM users
       WHERE email = ANY($1::text[])
          OR email LIKE 'tester_%@example.com'
          OR email LIKE 'phase5%@example.com'
       ORDER BY id`,
      [KNOWN_DEMO_USER_EMAILS]
    );

    const { rows: demoOrders } = await client.query(
      `SELECT o.id, o.order_number, o.user_id, u.email AS user_email, o.status, o.total, o.created_at
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.order_number = ANY($1::text[])
          OR u.email = ANY($2::text[])
          OR u.email LIKE 'tester_%@example.com'
          OR u.email LIKE 'phase5%@example.com'
       ORDER BY o.id`,
      [KNOWN_DEMO_ORDER_NUMBERS, KNOWN_DEMO_USER_EMAILS]
    );

    const { rows: demoInvoices } = await client.query(
      `SELECT i.id, i.invoice_number, i.order_id, i.amount
       FROM invoices i
       WHERE i.invoice_number = ANY($1::text[])
          OR i.order_id = ANY($2::int[])
       ORDER BY i.id`,
      [KNOWN_DEMO_INVOICE_NUMBERS, demoOrders.map((o) => o.id)]
    );

    const { rows: demoPayments } = await client.query(
      `SELECT p.id, p.order_id, p.user_id, p.provider, p.provider_payment_id, p.amount, p.status
       FROM payments p
       WHERE p.provider_payment_id LIKE 'pay_MB_demo_%'
          OR p.provider_payment_id LIKE 'pay_MB_rent_%'
          OR p.order_id = ANY($1::int[])
       ORDER BY p.id`,
      [demoOrders.map((o) => o.id)]
    );

    const { rows: demoProducts } = await client.query(
      `SELECT p.id, p.name, p.slug, p.category_id, p.is_active
       FROM products p
       WHERE p.name LIKE '%Phase 5.%'
          OR p.slug LIKE 'navy-velvet-blazer-%'
          OR p.slug LIKE 'test-%'
       ORDER BY p.id`
    );

    const { rows: emptyCategories } = await client.query(
      `SELECT c.id, c.name, c.slug, COUNT(p.id)::int AS total_products
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id
       GROUP BY c.id
       HAVING COUNT(p.id) = 0
       ORDER BY c.id`
    );

    await client.query('COMMIT');

    console.log('\n=== 3. DRY-RUN CLEANUP PLAN (NO RECORDS MODIFIED) ===');
    console.log('Confirmed demo/test users:', demoUsers);
    console.log('Confirmed demo/test orders:', demoOrders);
    console.log('Confirmed demo/test invoices:', demoInvoices);
    console.log('Confirmed demo/test payments:', demoPayments);
    console.log('Confirmed test products:', demoProducts);
    console.log('Empty categories (review before removal):', emptyCategories);
    console.log('\nRecommended safe deletion order (ONLY after explicit user approval):');
    console.log('1. inventory_reservations -> 2. wishlists & reviews -> 3. invoices & payments -> 4. order_items & orders -> 5. addresses & users -> 6. products -> 7. empty approved categories');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

runBackupAndDryRun()
  .catch((err) => {
    console.error('Backup/dry-run audit failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
