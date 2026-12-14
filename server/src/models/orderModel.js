import { pool } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import * as Reservation from './reservationModel.js';
import { sendOrderShippedEmail } from '../services/emailService.js';
import { ORDER_STATUSES, PERMITTED_STATUS_TRANSITIONS } from '../validators/orderValidators.js';

export const initOrderItemSnapshotSchema = async () => {
  await pool.query(`
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_name VARCHAR(200);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_slug VARCHAR(200);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_image_url VARCHAR(500);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS sku VARCHAR(80);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS size VARCHAR(20);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS color VARCHAR(80);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS material VARCHAR(120);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS image_url VARCHAR(500);
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0;
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(10,2) NOT NULL DEFAULT 0;
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS line_total NUMERIC(10,2);

    DO $$
    DECLARE
      fk_name TEXT;
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'order_items' AND column_name = 'product_id' AND is_nullable = 'NO'
      ) THEN
        ALTER TABLE order_items ALTER COLUMN product_id DROP NOT NULL;
      END IF;

      SELECT tc.constraint_name INTO fk_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.referential_constraints rc
        ON tc.constraint_name = rc.constraint_name AND tc.table_schema = rc.constraint_schema
      WHERE tc.table_schema = current_schema()
        AND tc.table_name = 'order_items'
        AND tc.constraint_type = 'FOREIGN KEY'
        AND kcu.column_name = 'product_id'
        AND rc.delete_rule <> 'SET NULL'
      LIMIT 1;

      IF fk_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE order_items DROP CONSTRAINT %I', fk_name);
        ALTER TABLE order_items
          ADD CONSTRAINT order_items_product_id_fkey
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
      END IF;
    END $$;

    UPDATE order_items oi
    SET
      product_name = COALESCE(oi.product_name, src.product_name),
      product_slug = COALESCE(oi.product_slug, src.product_slug),
      product_image_url = COALESCE(oi.product_image_url, oi.image_url, src.image_url),
      image_url = COALESCE(oi.image_url, oi.product_image_url, src.image_url),
      sku = COALESCE(oi.sku, src.sku),
      size = COALESCE(oi.size, src.size),
      color = COALESCE(oi.color, src.color),
      material = COALESCE(oi.material, src.material),
      line_total = COALESCE(oi.line_total, ROUND(oi.quantity * oi.unit_price, 2))
    FROM (
      SELECT
        oi2.id AS order_item_id,
        p.name AS product_name,
        p.slug AS product_slug,
        p.color,
        p.material,
        pv.sku,
        pv.size,
        (SELECT img.url FROM product_images img WHERE img.product_id = p.id ORDER BY img.is_primary DESC, img.sort_order ASC LIMIT 1) AS image_url
      FROM order_items oi2
      LEFT JOIN product_variants pv ON pv.id = oi2.variant_id
      JOIN products p ON p.id = COALESCE(oi2.product_id, pv.product_id)
    ) AS src
    WHERE oi.id = src.order_item_id
      AND (oi.product_name IS NULL OR oi.sku IS NULL OR oi.size IS NULL OR oi.image_url IS NULL OR oi.product_image_url IS NULL OR oi.line_total IS NULL);

    UPDATE order_items
    SET
      image_url = COALESCE(image_url, product_image_url),
      product_image_url = COALESCE(product_image_url, image_url),
      line_total = COALESCE(line_total, ROUND(quantity * unit_price, 2))
    WHERE image_url IS DISTINCT FROM COALESCE(image_url, product_image_url)
       OR product_image_url IS DISTINCT FROM COALESCE(product_image_url, image_url)
       OR line_total IS NULL;
  `);
};

export const create = async (userId, {
  items,
  addressId = null,
  deliveryType = 'delivery',
  shippingAddress = null,
  discount = 0,
  tax = 0,
  shipping = 0,
  notes = null,
  paymentMethod = 'razorpay',
}) => {
  if (!items || !items.length) {
    throw new AppError('Order must contain at least one item', 400);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let subtotal = 0;
    const validatedItems = [];

    for (const item of items) {
      // 1. Lock variant row to serialize concurrent checks
      const { rows: variantRows } = await client.query(
        `SELECT pv.*, p.name AS product_name, p.slug AS product_slug,
           p.color AS product_color, p.material AS product_material,
           p.sale_price, p.is_purchasable, p.is_active,
           (
             SELECT url
             FROM product_images img
             WHERE img.product_id = p.id
             ORDER BY img.is_primary DESC, img.sort_order ASC
             LIMIT 1
           ) AS image_url
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id
         WHERE pv.id = $1 FOR UPDATE`,
        [item.variantId]
      );

      const variant = variantRows[0];
      if (!variant || !variant.is_active || !variant.is_purchasable) {
        throw new AppError(`Item "${item.name || 'product'}" is not available for purchase`, 400);
      }

      // 2. Calculate true available stock (physical stock minus active unexpired reservations)
      const { rows: resRows } = await client.query(
        `SELECT COALESCE(SUM(quantity), 0) AS reserved_quantity
         FROM inventory_reservations
         WHERE variant_id = $1
           AND status = 'active'
           AND expires_at > NOW()`,
        [variant.id]
      );
      const activeReserved = Number(resRows[0]?.reserved_quantity || 0);
      const availableStock = variant.stock_quantity - activeReserved;

      if (availableStock < item.quantity) {
        throw new AppError(
          `Insufficient stock for "${variant.product_name}" (Size: ${variant.size}). Available: ${Math.max(0, availableStock)}`,
          400
        );
      }

      const unitPrice = Number(variant.sale_price);
      const lineTotal = Number((unitPrice * item.quantity).toFixed(2));
      subtotal += lineTotal;

      validatedItems.push({
        productId: variant.product_id,
        variantId: variant.id,
        productName: variant.product_name,
        productSlug: variant.product_slug,
        productImageUrl: variant.image_url || null,
        imageUrl: variant.image_url || null,
        sku: variant.sku,
        size: variant.size,
        color: variant.product_color || null,
        material: variant.product_material || null,
        quantity: item.quantity,
        unitPrice,
        discountAmount: 0,
        taxAmount: 0,
        lineTotal,
      });

      // NOTE: Stock is NOT decremented here! It is temporarily reserved with a 15-minute expiry.
    }

    const total = Math.max(0, subtotal - Number(discount) + Number(tax) + Number(shipping));
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const orderNumber = `MB-ORD-${Date.now().toString().slice(-6)}-${randomSuffix}`;

    const { rows: orderRows } = await client.query(
      `INSERT INTO orders (
        order_number, user_id, address_id, delivery_type, shipping_address,
        subtotal, discount, tax, shipping, total, status, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11)
      RETURNING *`,
      [
        orderNumber,
        userId,
        addressId,
        deliveryType,
        shippingAddress ? (typeof shippingAddress === 'string' ? shippingAddress : JSON.stringify(shippingAddress)) : null,
        subtotal,
        discount,
        tax,
        shipping,
        total,
        notes,
      ]
    );

    const order = orderRows[0];

    for (const item of validatedItems) {
      await client.query(
        `INSERT INTO order_items (
          order_id, product_id, variant_id, quantity, unit_price,
          product_name, product_slug, product_image_url, sku, size, color, material,
          image_url, discount_amount, tax_amount, line_total
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          order.id,
          item.productId,
          item.variantId,
          item.quantity,
          item.unitPrice,
          item.productName,
          item.productSlug,
          item.imageUrl,
          item.sku,
          item.size,
          item.color,
          item.material,
          item.imageUrl,
          item.discountAmount,
          item.taxAmount,
          item.lineTotal,
        ]
      );
    }

    // 3. Atomically create 15-minute inventory reservations
    await Reservation.reserveInventory({
      userId,
      orderId: order.id,
      items: validatedItems,
      expiryMinutes: 15,
    }, client);

    // Auto-create invoice record
    const invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${randomSuffix}`;
    await client.query(
      `INSERT INTO invoices (invoice_number, order_id, amount, invoice_data)
       VALUES ($1, $2, $3, $4)`,
      [
        invoiceNumber,
        order.id,
        order.total,
        JSON.stringify({
          orderNumber,
          customerDetails: { userId },
          subtotal,
          discount,
          tax,
          shipping,
          total,
          items: validatedItems,
        }),
      ]
    );

    await client.query('COMMIT');
    return order;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

export const listMine = async (userId) => {
  const { rows: orders } = await pool.query(
    `SELECT o.*,
       (SELECT json_agg(json_build_object(
         'id', oi.id,
         'productId', oi.product_id,
         'productName', COALESCE(oi.product_name, p.name, 'Deleted Product'),
         'productSlug', COALESCE(p.slug, oi.product_slug),
         'productDeleted', (oi.product_id IS NULL OR p.id IS NULL),
         'productAvailable', (p.id IS NOT NULL AND p.is_active = true),
         'imageUrl', COALESCE(oi.image_url, oi.product_image_url, (SELECT url FROM product_images img WHERE img.product_id = p.id ORDER BY img.is_primary DESC, img.sort_order ASC LIMIT 1)),
         'variantId', oi.variant_id,
         'size', COALESCE(oi.size, pv.size),
         'sku', COALESCE(oi.sku, pv.sku),
         'color', COALESCE(oi.color, p.color),
         'material', COALESCE(oi.material, p.material),
         'quantity', oi.quantity,
         'unitPrice', oi.unit_price,
         'discountAmount', COALESCE(oi.discount_amount, 0),
         'taxAmount', COALESCE(oi.tax_amount, 0),
         'lineTotal', COALESCE(oi.line_total, oi.quantity * oi.unit_price)
       ) ORDER BY oi.id ASC) FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN product_variants pv ON pv.id = oi.variant_id
       WHERE oi.order_id = o.id) AS items,
       (SELECT i.invoice_number FROM invoices i WHERE i.order_id = o.id LIMIT 1) AS invoice_number
     FROM orders o
     WHERE o.user_id = $1
     ORDER BY o.created_at DESC`,
    [userId]
  );
  return orders;
};

export const getById = async (id, userId = null) => {
  const isNumeric = /^\d+$/.test(String(id || '').trim());
  const where = [isNumeric ? 'o.id = $1' : 'o.order_number = $1'];
  const params = [isNumeric ? parseInt(id, 10) : String(id || '').trim()];
  if (userId) {
    where.push(`o.user_id = $${params.length + 1}`);
    params.push(userId);
  }

  const { rows } = await pool.query(
    `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
       a.line1, a.line2, a.city, a.state, a.pincode,
       (SELECT json_agg(json_build_object(
         'id', oi.id,
         'productId', oi.product_id,
         'productName', COALESCE(oi.product_name, p.name, 'Deleted Product'),
         'productSlug', COALESCE(p.slug, oi.product_slug),
         'productDeleted', (oi.product_id IS NULL OR p.id IS NULL),
         'productAvailable', (p.id IS NOT NULL AND p.is_active = true),
         'imageUrl', COALESCE(oi.image_url, oi.product_image_url, (SELECT url FROM product_images img WHERE img.product_id = p.id ORDER BY img.is_primary DESC, img.sort_order ASC LIMIT 1)),
         'variantId', oi.variant_id,
         'size', COALESCE(oi.size, pv.size),
         'sku', COALESCE(oi.sku, pv.sku),
         'color', COALESCE(oi.color, p.color),
         'material', COALESCE(oi.material, p.material),
         'quantity', oi.quantity,
         'unitPrice', oi.unit_price,
         'discountAmount', COALESCE(oi.discount_amount, 0),
         'taxAmount', COALESCE(oi.tax_amount, 0),
         'lineTotal', COALESCE(oi.line_total, oi.quantity * oi.unit_price)
       ) ORDER BY oi.id ASC) FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN product_variants pv ON pv.id = oi.variant_id
       WHERE oi.order_id = o.id) AS items,
       (SELECT json_build_object(
         'id', p.id,
         'provider', p.provider,
         'status', p.status,
         'amount', p.amount,
         'paymentId', p.provider_payment_id,
         'refundStatus', p.refund_status,
         'refundAmount', p.refund_amount
       ) FROM payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1) AS payment,
       (SELECT i.invoice_number FROM invoices i WHERE i.order_id = o.id LIMIT 1) AS invoice_number
     FROM orders o
     JOIN users u ON u.id = o.user_id
     LEFT JOIN addresses a ON a.id = o.address_id
     WHERE ${where.join(' AND ')} LIMIT 1`,
    params
  );
  return rows[0] || null;
};

export const listAll = async ({ status, search, page = 1, limit = 20 }) => {
  const where = [];
  const params = [];

  if (status) {
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }

  if (search) {
    params.push(`%${search.trim()}%`);
    const p1 = params.length;
    params.push(`%${search.trim()}%`);
    const p2 = params.length;
    where.push(`(o.order_number ILIKE $${p1} OR u.full_name ILIKE $${p2} OR u.email ILIKE $${p2})`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countRes = await pool.query(
    `SELECT COUNT(*) AS total FROM orders o JOIN users u ON u.id = o.user_id ${whereSql}`,
    params
  );
  const total = Number(countRes.rows[0]?.total || 0);

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const offset = (safePage - 1) * safeLimit;
  const queryParams = [...params, safeLimit, offset];

  const { rows: items } = await pool.query(
    `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email,
       (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count,
       (SELECT i.invoice_number FROM invoices i WHERE i.order_id = o.id LIMIT 1) AS invoice_number
     FROM orders o
     JOIN users u ON u.id = o.user_id
     ${whereSql}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    queryParams
  );

  return { items, total };
};

export const updateStatus = async (
  id,
  { status, trackingNumber, notes, reason, actorId = null, actorRole = 'admin', reqIp = null, restock = null } = {},
  externalClient = null
) => {
  const isOuterClient = Boolean(externalClient && externalClient.query);
  const client = isOuterClient ? externalClient : await pool.connect();

  try {
    if (!isOuterClient) await client.query('BEGIN');

    const isNumeric = /^\d+$/.test(String(id || '').trim());
    const whereClause = isNumeric ? 'WHERE id = $1' : 'WHERE order_number = $1';
    const whereParam = isNumeric ? parseInt(id, 10) : String(id || '').trim();

    const { rows: existing } = await client.query(
      `SELECT * FROM orders ${whereClause} FOR UPDATE`,
      [whereParam]
    );
    if (!existing.length) throw new AppError('Order not found', 404);
    const order = existing[0];

    // 1. Validate status format and presence
    let targetStatus = order.status;
    if (status !== undefined && status !== null) {
      const cleanStatus = String(status).trim().toLowerCase();
      if (!ORDER_STATUSES.includes(cleanStatus)) {
        throw new AppError(
          `Invalid order status: "${status}". Permitted statuses are: ${ORDER_STATUSES.join(', ')}`,
          400
        );
      }
      targetStatus = cleanStatus;
    }

    let didRestock = false;
    let stockPolicyNote = null;

    // 2. Validate state machine transition rules
    if (targetStatus !== order.status) {
      const permitted = PERMITTED_STATUS_TRANSITIONS[order.status] || [];

      if (order.status === 'cancelled') {
        throw new AppError('Cannot modify a cancelled order. Cancelled orders are terminal and cannot be reopened.', 409);
      }

      if (order.status === 'delivered' && targetStatus !== 'refunded') {
        throw new AppError(`Cannot change delivered order to "${targetStatus}". Delivered orders can only be refunded upon return.`, 409);
      }

      if (order.status === 'refunded') {
        throw new AppError('Cannot modify a refunded order. Refunded orders are terminal and cannot be reopened.', 409);
      }

      if (!permitted.includes(targetStatus)) {
        throw new AppError(
          `Invalid status transition: Cannot change order from "${order.status}" to "${targetStatus}".`,
          409
        );
      }

      // 3. Payment verification requirement:
      // Online orders cannot transition from 'pending' to 'confirmed' without a verified payment in database
      if (order.status === 'pending' && targetStatus === 'confirmed') {
        const { rows: payRows } = await client.query(
          "SELECT id, provider, status FROM payments WHERE order_id = $1 AND status = 'paid' LIMIT 1",
          [order.id]
        );
        if (!payRows.length) {
          throw new AppError(
            'Cannot mark order as confirmed without a verified payment record. Online payments must be verified through the payment gateway.',
            409
          );
        }
      }

      // 4. Inventory synchronization on status transitions
      if (targetStatus === 'cancelled') {
        if (order.status === 'confirmed') {
          // Confirmed order was in atelier preparation (not yet dispatched).
          // Restores physical stock exactly once.
          const { rows: orderItems } = await client.query(
            'SELECT variant_id, quantity FROM order_items WHERE order_id = $1',
            [order.id]
          );
          for (const item of orderItems) {
            if (item.variant_id) {
              await client.query(
                'UPDATE product_variants SET stock_quantity = stock_quantity + $1 WHERE id = $2',
                [item.quantity, item.variant_id]
              );
            }
          }
          didRestock = true;
          stockPolicyNote = 'Physical stock restored to atelier inventory';
        } else if (order.status === 'shipped') {
          // Shipped order: Garment was handed over to courier (in transit).
          // Explicit Stock Policy: Physical stock is WITHHELD until item physically returns to atelier and passes quality inspection.
          // Restocking only occurs if explicitly confirmed by administrator (restock === true).
          if (restock === true) {
            const { rows: orderItems } = await client.query(
              'SELECT variant_id, quantity FROM order_items WHERE order_id = $1',
              [order.id]
            );
            for (const item of orderItems) {
              if (item.variant_id) {
                await client.query(
                  'UPDATE product_variants SET stock_quantity = stock_quantity + $1 WHERE id = $2',
                  [item.quantity, item.variant_id]
                );
              }
            }
            didRestock = true;
            stockPolicyNote = 'Shipped order cancelled & restocked following physical atelier inspection';
          } else {
            stockPolicyNote = 'Shipped order cancelled: Item in transit (RTO). Physical stock withheld pending atelier return inspection';
          }
        }
        // Release active reservations if any still exist
        await Reservation.releaseReservationsForOrder(order.id, 'released', client);

        // If order had an uncollected COD payment in 'created' status, mark as 'failed' (uncollected / cancelled)
        await client.query(
          "UPDATE payments SET status = 'failed' WHERE order_id = $1 AND provider = 'cod' AND status = 'created'",
          [order.id]
        );
      }
    }

    // 5. Update order record
    const { rows: updated } = await client.query(
      `UPDATE orders SET
        status = $1,
        tracking_number = COALESCE($2, tracking_number),
        notes = COALESCE($3, notes),
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $4
       RETURNING *`,
      [targetStatus, trackingNumber || null, notes || null, order.id]
    );

    // 6. Record atomic audit log entry if status changed
    if (targetStatus !== order.status) {
      const auditDetails = {
        orderId: order.id,
        orderNumber: order.order_number,
        previousStatus: order.status,
        newStatus: targetStatus,
        actionSource: actorRole === 'admin' ? 'admin_portal' : 'customer_storefront',
        actorId,
        actorRole,
        reason: reason || notes || null,
        trackingNumber: trackingNumber || order.tracking_number || null,
        didRestock,
        stockPolicyNote,
      };

      await client.query(
        `INSERT INTO audit_logs (
          user_id, action, entity_type, entity_id, details, ip_address, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
        [
          actorId,
          targetStatus === 'cancelled' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_UPDATE',
          'orders',
          String(order.id),
          JSON.stringify(auditDetails),
          reqIp || null,
        ]
      );
    }

    if (!isOuterClient) await client.query('COMMIT');

    if (order.status === 'confirmed' && targetStatus === 'shipped') {
      sendOrderShippedEmail(updated[0].id).catch((err) => {
        console.error('Order shipped email failed:', err.message);
      });
    }

    return updated[0];
  } catch (err) {
    if (!isOuterClient) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (!isOuterClient) client.release();
  }
};

