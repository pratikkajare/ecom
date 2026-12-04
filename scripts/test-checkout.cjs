const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHmac, randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const load = (name) => require(resolve(name));
const { PGlite } = require(process.env.ECOM_TEST_PGLITE_PATH || '@electric-sql/pglite');
const webhookSecret = randomUUID() + randomUUID();
process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
load('apps/order-service/node_modules/reflect-metadata');
const { CatalogController } = load('apps/catalog-service/dist/catalog.controller');
const { CatalogService } = load('apps/catalog-service/dist/catalog.service');
const { CatalogAdminController } = load('apps/catalog-service/dist/catalog-admin.controller');
const { CatalogAdminService } = load('apps/catalog-service/dist/catalog-admin.service');
const { createCatalogDatabase } = load('apps/catalog-service/dist/db/catalog.database');
const { InventoryController } = load('apps/inventory-service/dist/inventory.controller');
const { InventoryService } = load('apps/inventory-service/dist/inventory.service');
const { OrdersController, PaymentOutcomesController } = load('apps/order-service/dist/orders.controller');
const { OrdersService } = load('apps/order-service/dist/orders.service');
const { AttemptsController } = load('apps/payment-service/dist/attempts.controller');
const { AttemptsService } = load('apps/payment-service/dist/attempts.service');
const { CommerceController } = load('apps/api-gateway/dist/commerce.controller');
const { CommerceService } = load('apps/api-gateway/dist/commerce.service');
const { PaymentEventsController } = load('apps/payment-service/dist/payment-events.controller');
const { PaymentEventsService } = load('apps/payment-service/dist/payment-events.service');
const { IdentityController } = load('apps/identity-service/dist/identity.controller');
const { IdentityService } = load('apps/identity-service/dist/identity.service');
const { Inbox } = load('apps/notification-service/dist/inbox.service');
const { publishOutbox } = load('packages/runtime/index.cjs');
const postgres = new PGlite();
let queue = Promise.resolve();
async function acquire() {
  let release;
  const previous = queue;
  queue = new Promise((resolve) => { release = resolve; });
  await previous;
  return release;
}
async function query(sql, params, options) {
  const result = await postgres.query(sql, params, options);
  return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
}
const database = {
  async query(sql, params, options) {
    const release = await acquire();
    try { return await query(sql, params, options); } finally { release(); }
  },
  async connect() {
    const release = await acquire();
    return { query, release };
  },
};
const catalogDatabase = createCatalogDatabase({
  query(statement, params) {
    return database.query(statement.text, params, { rowMode: statement.rowMode });
  },
});

const tote = '20000000-0000-4000-8000-000000000001';
const desk = '20000000-0000-4000-8000-000000000002';
const orderBody = (productId, quantity) => ({ items: [{ productId, quantity }] });
const stock = async (id) => {
  const result = await gateway.getStock(id);
  return [result.availableQuantity, result.reservedQuantity];
};
const attemptCount = async (id) => Number((await database.query('SELECT count(*) FROM payments.attempts WHERE order_id = $1', [id])).rows[0].count);
const savedOrderId = async (key) => (await database.query('SELECT id FROM orders.orders WHERE idempotency_key = $1', [key])).rows[0].id;
const hasStatus = (status) => (error) => error.getStatus?.() === status;
const catalog = new CatalogController(new CatalogService(catalogDatabase));
const catalogAdmin = new CatalogAdminController(new CatalogAdminService(catalogDatabase));
const inventory = new InventoryController(new InventoryService(database));
const ordersService = new OrdersService(database);
const orders = new OrdersController(ordersService);
const attempts = new AttemptsController(new AttemptsService(database));
const gateway = new CommerceController(new CommerceService());
const paymentEvents = new PaymentEventsController(new PaymentEventsService(database));
const outcomes = new PaymentOutcomesController(ordersService);
const identity = new IdentityController(new IdentityService(database));
const inbox = new Inbox(database);
let loseReservationResponse = false;
let loseCommitResponse = false;
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  const path = url.pathname.split('/').slice(1);
  const body = init?.body ? JSON.parse(init.body) : undefined;
  try {
    let data;
    const headers = new Headers(init?.headers);
    switch (url.port) {
      case '3001':
        if (path[2] === 'products') {
          data = await gateway.listProducts(Object.fromEntries(url.searchParams));
        } else if (path[4] === 'payment') {
          data = await gateway.mockPayment(path[3], body, headers.get('Authorization') ?? undefined);
        } else {
          data = await gateway.placeOrder(headers.get('Idempotency-Key'), body, headers.get('Authorization') ?? undefined);
        }
        break;
      case '3002':
        if (path[0] === 'admin') {
          data = init?.method === 'POST' ? await catalogAdmin.create(body)
            : init?.method === 'PUT' ? await catalogAdmin.update(path[2], body)
            : path[2] ? await catalogAdmin.get(path[2]) : await catalogAdmin.list();
        } else {
          data = path[3] ? await catalog.getProduct(path[3]) : await catalog.listProducts(
            Number(url.searchParams.get('limit') || 20), Number(url.searchParams.get('offset') || 0),
            url.searchParams.get('q') ?? undefined, url.searchParams.get('categoryId') ?? undefined,
          );
        }
        break;
      case '3003':
        if (path[0] === 'api') {
          data = await inventory.getStock(path[3]);
        } else if (path[0] === 'admin') {
          data = await inventory.setStock(path[2], body);
        } else if (!path[1]) {
          data = await inventory.reserve(body);
          if (loseReservationResponse) {
            loseReservationResponse = false;
            throw new Error('Connection closed after reservation committed');
          }
        } else if (path[2] === 'commit') {
          data = await inventory.commit(path[1]);
          if (loseCommitResponse) {
            loseCommitResponse = false;
            throw new Error('Connection closed after stock committed');
          }
        } else {
          data = await inventory.release(path[1]);
        }
        break;
      case '3004':
        if (path[0] === 'admin') {
          data = await ordersService.getForAdmin(path[2]);
          break;
        }
        if (!path[3]) {
          data = init?.method === 'POST'
            ? await orders.place(headers.get('Idempotency-Key'), body, headers.get('X-Customer-Id') ?? undefined)
            : await orders.list(headers.get('X-Customer-Id') ?? undefined);
        } else {
          data = path[4] ? await orders.pay(path[3], body, headers.get('X-Customer-Id') ?? undefined) : await orders.get(path[3], headers.get('X-Customer-Id') ?? undefined);
        }
        break;
      case '3005':
        if (path[0] === 'admin') {
          data = init.method === 'POST'
            ? await paymentEvents.refund(path[2], headers.get('Idempotency-Key'), headers.get('X-Customer-Id'), body)
            : await paymentEvents.list(path[2]);
        } else {
          data = await attempts.record(body);
        }
        break;
      case '3006':
        data = await identity.session(headers.get('Authorization') ?? undefined);
        break;
      case '3007':
        data = await inbox.list(headers.get('X-Customer-Id') ?? undefined);
        break;
      default:
        throw new Error('Unexpected service address');
    }
    return Response.json(data);
  } catch (error) {
    if (!error.getStatus) throw error;
    return Response.json(error.getResponse(), { status: error.getStatus() });
  }
};

async function setup() {
  await postgres.exec('CREATE SCHEMA catalog; CREATE SCHEMA inventory; CREATE SCHEMA orders; CREATE SCHEMA payments; CREATE SCHEMA identity; CREATE SCHEMA notifications');
  for (const path of [
    'apps/catalog-service/db/migrations/001_catalog.sql',
    'apps/inventory-service/db/migrations/001_inventory.sql',
    'apps/inventory-service/db/migrations/002_checkout_rejections.sql',
    'apps/order-service/db/migrations/001_orders.sql',
    'apps/order-service/db/migrations/002_outbox.sql',
    'apps/payment-service/db/migrations/001_attempts.sql',
    'apps/payment-service/db/migrations/002_events_refunds.sql',
    'apps/identity-service/db/migrations/001_identity.sql',
    'apps/notification-service/db/migrations/001_notifications.sql',
    'apps/catalog-service/db/seed.sql',
    'apps/inventory-service/db/seed.sql',
  ]) {
    await postgres.exec(readFileSync(path, 'utf8'));
  }
}
(async () => {
  try {
    await setup();
    delete process.env.DEMO_CHECKOUT;
    await assert.rejects(gateway.listOrders(), hasStatus(401));
    process.env.DEMO_CHECKOUT = '1';
    const key = randomUUID();
    const items = [{ productId: desk, quantity: 2 }, { productId: tote, quantity: 1 }];
    const [first, replay] = await Promise.all([
      gateway.placeOrder(key, { items }),
      gateway.placeOrder(key, { items: [...items].reverse() }),
    ]);
    assert.equal(first.id, replay.id);
    assert.equal(first.status, 'PENDING_PAYMENT');
    assert.equal(first.total, '2397.00');
    assert.deepEqual(await stock(tote), [19, 1]);
    await assert.rejects(gateway.placeOrder(key, orderBody(tote, 2)), hasStatus(409));
    await assert.rejects(gateway.placeOrder(undefined, orderBody(tote, 2)), hasStatus(400));

    loseCommitResponse = true;
    await assert.rejects(gateway.mockPayment(first.id, { outcome: 'SUCCESS' }), hasStatus(503));
    assert.equal((await gateway.getOrder(first.id)).status, 'PROCESSING_PAYMENT');
    assert.deepEqual(await stock(tote), [19, 0]);
    assert.equal(await attemptCount(first.id), 1);
    await assert.rejects(gateway.mockPayment(first.id, { outcome: 'FAILURE' }), hasStatus(409));
    await ordersService.recover();
    const confirmed = await gateway.mockPayment(first.id, { outcome: 'SUCCESS' });
    assert.equal(confirmed.status, 'CONFIRMED');
    assert.ok(confirmed.paymentId);
    assert.equal((await gateway.mockPayment(first.id, { outcome: 'SUCCESS' })).paymentId, confirmed.paymentId);
    assert.equal(await attemptCount(first.id), 1);
    assert.deepEqual(await stock(tote), [19, 0]);
    console.log('Passed: canonical idempotency keys, exact totals, and recovery after a lost inventory commit response');

    const recoverKey = randomUUID();
    loseReservationResponse = true;
    await assert.rejects(gateway.placeOrder(recoverKey, orderBody(tote, 3)), hasStatus(503));
    assert.deepEqual(await stock(tote), [16, 3]);
    await ordersService.recover();
    const reserve = await gateway.placeOrder(recoverKey, orderBody(tote, 3));
    assert.equal(reserve.status, 'PENDING_PAYMENT');
    const failure = await gateway.mockPayment(reserve.id, { outcome: 'FAILURE' });
    assert.equal(failure.status, 'PAYMENT_FAILED');
    assert.equal((await gateway.mockPayment(reserve.id, { outcome: 'FAILURE' })).paymentId, failure.paymentId);
    assert.equal(await attemptCount(reserve.id), 1);
    assert.deepEqual(await stock(tote), [19, 0]);
    console.log('Passed: lost reservation response, payment failure, and repeated release');

    const deniedKey = randomUUID();
    await assert.rejects(gateway.placeOrder(deniedKey, { items: [
      { productId: tote, quantity: 1 }, { productId: desk, quantity: 200 },
    ] }), hasStatus(409));
    assert.deepEqual(await stock(tote), [19, 0]);
    const deniedId = await savedOrderId(deniedKey);
    assert.equal((await gateway.getOrder(deniedId)).status, 'OUT_OF_STOCK');
    await database.query('UPDATE inventory.stock SET available_quantity = 250 WHERE product_id = $1', [desk]);
    await assert.rejects(inventory.reserve({ orderId: deniedId, items: [
      { productId: tote, quantity: 1 }, { productId: desk, quantity: 200 },
    ], finalizeOnConflict: true }), hasStatus(409));
    console.log('Passed: rollback and stable rejection after stock is replenished');

    const expired = await gateway.placeOrder(randomUUID(), orderBody(tote, 2));
    await database.query("UPDATE orders.orders SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.id]);
    await ordersService.recover();
    assert.equal((await gateway.getOrder(expired.id)).status, 'EXPIRED');
    await assert.rejects(gateway.mockPayment(expired.id, { outcome: 'SUCCESS' }), hasStatus(409));
    assert.equal(await attemptCount(expired.id), 0);
    assert.deepEqual(await stock(tote), [19, 0]);

    const late = await gateway.placeOrder(randomUUID(), orderBody(tote, 2));
    await database.query("UPDATE orders.orders SET expires_at = now() - interval '1 second' WHERE id = $1", [late.id]);
    await assert.rejects(gateway.mockPayment(late.id, { outcome: 'SUCCESS' }), hasStatus(409));
    assert.equal((await gateway.getOrder(late.id)).status, 'EXPIRED');
    assert.equal(await attemptCount(late.id), 0);
    assert.deepEqual(await stock(tote), [19, 0]);
    assert.equal((await gateway.listOrders()).items.length, 5);
    console.log('Passed: automatic expiration, late payment rejection, stock restoration, and order history');

    // Preserve the original deadline after inventory succeeds but the response disappears.
    const recoveryKey = randomUUID();
    loseReservationResponse = true;
    await assert.rejects(gateway.placeOrder(recoveryKey, orderBody(tote, 1)), hasStatus(503));
    const recoveryId = await savedOrderId(recoveryKey);
    const { rows: [before] } = await database.query('SELECT expires_at FROM orders.orders WHERE id = $1', [recoveryId]);
    assert.ok(before.expires_at);
    await database.query("UPDATE orders.orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [recoveryId]);
    await ordersService.recover();
    assert.equal((await gateway.getOrder(recoveryId)).status, 'EXPIRED');
    await assert.rejects(gateway.mockPayment(recoveryId, { outcome: 'SUCCESS' }), hasStatus(409));
    assert.deepEqual(await stock(tote), [19, 0]);
    console.log('Passed: recovery preserves the original payment deadline');

    delete process.env.DEMO_CHECKOUT;
    const credentials = { name: 'Sample Customer', email: 'customer@example.com', password: 'test-only-password' };
    const registered = await identity.register(credentials);
    const signedIn = await identity.login(credentials);
    assert.equal(signedIn.user.id, registered.user.id);
    const auth = 'Bearer ' + signedIn.token;
    const outsider = await identity.register({ ...credentials, email: 'outsider@example.com' });
    const outsiderAuth = 'Bearer ' + outsider.token;
    const purchase = await gateway.placeOrder(randomUUID(), orderBody(tote, 1), auth);
    await assert.rejects(gateway.getOrder(purchase.id, outsiderAuth), hasStatus(404));
    await assert.rejects(gateway.mockPayment(purchase.id, { outcome: 'SUCCESS' }, outsiderAuth), hasStatus(404));
    await assert.rejects(gateway.refund(purchase.id, 'customer-refund', { amountMinor: '20000' }, auth), hasStatus(403));

    const event = { eventId: randomUUID(), orderId: purchase.id, outcome: 'SUCCESS' };
    const sign = (body) => {
      const rawBody = Buffer.from(JSON.stringify(body));
      const now = String(Math.floor(Date.now() / 1000));
      const mac = createHmac('sha256', webhookSecret).update(now + '.').update(rawBody).digest('hex');
      return [{ rawBody }, 't=' + now + ',v1=' + mac];
    };
    await assert.rejects(paymentEvents.webhook(sign(event)[0], 'forged'), hasStatus(401));
    assert.equal((await paymentEvents.webhook(...sign(event))).duplicate, false);
    assert.equal((await paymentEvents.webhook(...sign(event))).duplicate, true);
    await assert.rejects(paymentEvents.webhook(...sign({ ...event, outcome: 'FAILURE' })), hasStatus(409));
    await publishOutbox(database, 'payments', (payload) => outcomes.receive(payload));
    assert.equal((await gateway.getOrder(purchase.id, auth)).status, 'CONFIRMED');
    assert.equal(await attemptCount(purchase.id), 1);
    await publishOutbox(database, 'orders', (payload) => inbox.receive(payload));
    assert.equal((await gateway.inbox(auth)).items.length, 1);

    await database.query("UPDATE identity.users SET role = 'admin' WHERE id = $1", [outsider.user.id]);
    const secondCategory = (await catalog.listCategories()).items[0];
    const draft = {
      sku: 'TEST-001', name: 'Test item', description: 'Test fixture', categoryId: secondCategory.id,
      price: '15.50', currency: 'INR', status: 'DRAFT',
    };
    await assert.rejects(gateway.addProduct(draft, auth), hasStatus(403));
    const item = await gateway.addProduct(draft, outsiderAuth);
    await assert.rejects(gateway.addProduct(draft, outsiderAuth), hasStatus(409));
    await assert.rejects(gateway.addProduct({ ...draft, sku: 'INVALID-CATEGORY', categoryId: randomUUID() }, outsiderAuth), hasStatus(400));
    await assert.rejects(gateway.getProduct(item.id), hasStatus(404));
    assert.equal((await gateway.updateProduct(item.id, { ...draft, status: 'ACTIVE' }, outsiderAuth)).status, 'ACTIVE');
    const testStock = await gateway.setStock(item.id, { availableQuantity: 7 }, outsiderAuth);
    assert.equal(testStock.availableQuantity, 7);
    assert.equal((await gateway.getProduct(item.id)).price, '15.50');
    const firstPage = await gateway.listProducts({ limit: '1' });
    assert.deepEqual(firstPage.items.map(({ id }) => id), [tote]);
    assert.equal(firstPage.hasMore, true);
    const searchPage = await gateway.listProducts({ q: '  tEsT-001  ', categoryId: secondCategory.id });
    assert.deepEqual(searchPage.items.map(({ id, categoryName }) => ({ id, categoryName })), [
      { id: item.id, categoryName: secondCategory.name },
    ]);
    assert.deepEqual((await gateway.listProducts({ q: '%' })).items, []);
    console.log('Passed: Drizzle catalog pagination, literal search, product writes, and constraint errors');

    const refund = await gateway.refund(purchase.id, 'retry-refund', { amountMinor: '20000' }, outsiderAuth);
    const repeatedRefund = await gateway.refund(purchase.id, 'retry-refund', { amountMinor: '20000' }, outsiderAuth);
    assert.equal(repeatedRefund.id, refund.id);
    await assert.rejects(gateway.refund(purchase.id, 'over-refund', { amountMinor: '40000' }, outsiderAuth), hasStatus(409));
    await gateway.refund(purchase.id, 'remaining-refund', { amountMinor: '39900' }, outsiderAuth);
    await publishOutbox(database, 'payments', (payload) => inbox.receive(payload));
    assert.equal((await gateway.inbox(auth)).items.length, 3);
    assert.equal((await gateway.inbox(outsiderAuth)).items.length, 0);
    if (process.env.ECOM_CHECKOUT_BENCHMARK === '1') {
      process.env.ECOM_LOAD_URL = 'http://127.0.0.1:3001';
      process.env.ECOM_LOAD_CONCURRENCY = '4';
      process.env.ECOM_LOAD_REQUESTS = '100';
      delete process.env.ECOM_LOAD_ORDER_PRODUCT;
      await import('./load.mjs?isolated-catalog');
      process.env.ECOM_LOAD_REQUESTS = '20';
      process.env.ECOM_LOAD_ORDER_PRODUCT = tote;
      process.env.ECOM_LOAD_TOKEN = signedIn.token;
      await import('./load.mjs?isolated-order');
      assert.deepEqual(await stock(tote), [18, 0]);
      const { rows } = await database.query(`
        EXPLAIN (COSTS OFF)
        SELECT id FROM catalog.products WHERE status = 'ACTIVE'
        ORDER BY name, id LIMIT 12
      `);
      console.log('Seeded catalog query plan:', rows.map((row) => row['QUERY PLAN']).join(' '));
      if (process.exitCode) throw new Error('Isolated load run failed');
    }
    await identity.logout(auth);
    await assert.rejects(gateway.listOrders(auth), hasStatus(401));
    console.log('Passed: isolated customer sessions, signed webhook deduplication, notifications, and bounded refunds');

  } finally {
    await postgres.close();
  }
})().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
