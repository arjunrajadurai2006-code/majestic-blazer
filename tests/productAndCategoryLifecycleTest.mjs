import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('Schema migration: order_items supports ON DELETE SET NULL and product snapshots', () => {
  const schema = read('database/schema.sql');

  assert.match(schema, /product_id\s+INTEGER\s+NULL\s+REFERENCES\s+products\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);
  for (const col of ['product_name', 'product_slug', 'product_image_url', 'sku', 'size', 'color', 'material']) {
    assert.match(schema, new RegExp(`ADD\\s+COLUMN\\s+IF\\s+NOT\\s+EXISTS\\s+${col}\\b`, 'i'));
  }
  assert.match(schema, /ALTER\s+COLUMN\s+product_id\s+DROP\s+NOT\s+NULL/i);
  assert.match(schema, /UPDATE\s+order_items\s+oi/i);
});

test('Backend Product CRUD: permanent deletion with order snapshot preservation & partial status toggle', () => {
  const productModel = read('server/src/models/productModel.js');
  const productController = read('server/src/controllers/productController.js');
  const productRoutes = read('server/src/routes/productRoutes.js');

  assert.match(productModel, /export\s+const\s+updateStatus\s*=/);
  assert.match(productModel, /UPDATE\s+order_items\s+oi[\s\S]*product_id\s*=\s*NULL/i);
  assert.match(productModel, /DELETE\s+FROM\s+products\s+WHERE\s+id\s*=\s*\$1/i);
  assert.doesNotMatch(productModel, /archived:\s*true/);

  assert.match(productController, /export\s+const\s+updateStatus\s*=/);
  assert.match(productRoutes, /router\.patch\(['"]\/:id\/status['"],\s*authenticate,\s*authorize\(['"]admin['"]\),\s*(?:validateProductId,\s*)?ctrl\.updateStatus\)/);
});

test('Backend Category management: status toggle, total product count, and safe reassignment on delete', () => {
  const categoryModel = read('server/src/models/categoryModel.js');
  const categoryController = read('server/src/controllers/categoryController.js');
  const categoryRoutes = read('server/src/routes/categoryRoutes.js');

  assert.match(categoryModel, /AS\s+total_products_count/i);
  assert.match(categoryModel, /export\s+const\s+updateStatus\s*=/);
  assert.match(categoryModel, /reassignToCategoryId/);
  assert.match(categoryModel, /UPDATE\s+products\s+SET\s+category_id\s*=\s*\$1/i);
  assert.match(categoryModel, /DELETE\s+FROM\s+categories\s+WHERE\s+id\s*=\s*\$1/i);

  assert.match(categoryController, /export\s+const\s+updateStatus\s*=/);
  assert.match(categoryController, /reassignToCategoryId/);
  assert.match(categoryRoutes, /router\.patch\(['"]\/:id\/status['"],\s*authenticate,\s*authorize\(['"]admin['"]\),\s*(?:validateCategoryId,\s*)?ctrl\.updateStatus\)/);
});

test('Order & POS models preserve and read historical snapshots via LEFT JOIN', () => {
  const orderModel = read('server/src/models/orderModel.js');
  const posController = read('server/src/controllers/posController.js');

  assert.match(orderModel, /INSERT\s+INTO\s+order_items[\s\S]*product_name,\s*product_slug,\s*product_image_url,\s*sku,\s*size/i);
  assert.match(orderModel, /LEFT\s+JOIN\s+products\s+p\s+ON\s+p\.id\s*=\s*oi\.product_id/i);
  assert.doesNotMatch(orderModel, /FROM\s+order_items\s+oi\s+JOIN\s+products\s+p/i);
  assert.match(orderModel, /COALESCE\(oi\.product_name,\s*p\.name,\s*'Deleted Product'\)/i);

  assert.match(posController, /INSERT\s+INTO\s+order_items[\s\S]*product_name,\s*product_slug,\s*product_image_url,\s*sku,\s*size/i);
  assert.match(posController, /LEFT\s+JOIN\s+products\s+p\s+ON\s+p\.id\s*=\s*oi\.product_id/i);
  assert.match(posController, /LEFT\s+JOIN\s+product_variants\s+pv\s+ON\s+pv\.id\s*=\s*oi\.variant_id/i);
});

test('Admin & Customer UI: clickable category toggle, reassignment modal, and deleted-product order rendering', () => {
  const adminProducts = read('admin/src/pages/Products.jsx');
  const adminCategories = read('admin/src/pages/Categories.jsx');
  const clientOrders = read('client/src/pages/Orders.jsx');
  const clientOrderDetails = read('client/src/pages/OrderDetails.jsx');

  assert.match(adminProducts, /api\.patch\(`\/products\/\$\{product\.id\}\/status`/);
  assert.match(adminProducts, /disabled=\{busyId === p\.id\}/);
  assert.match(adminProducts, /\/categories\?includeInactive=true/);

  assert.match(adminCategories, /api\.patch\(`\/categories\/\$\{category\.id\}\/status`/);
  assert.match(adminCategories, /onClick=\{\(\)\s*=>\s*handleToggleActive\(c\)\}/);
  assert.match(adminCategories, /Reassign Products Before Deleting/);
  assert.match(adminCategories, /reassignToCategoryId/);

  assert.match(clientOrders, /!item\.productDeleted\s*&&\s*item\.productSlug/);
  assert.match(clientOrderDetails, /!item\.productDeleted\s*&&\s*Boolean\(item\.productSlug\)/);
});
