import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { HttpException } from '@nestjs/common';
import { Pool } from 'pg';
import { InventoryService } from '../src/inventory.service';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('Set TEST_DATABASE_URL to a PostgreSQL test database with the inventory migrations applied');
}

const database = new Pool({
  connectionString: process.env.TEST_DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
const inventory = new InventoryService(database);
after(() => database.end());

function isConflict(error: unknown): boolean {
  return error instanceof HttpException && error.getStatus() === 409;
}

async function withStock(
  operation: (products: string[], orders: string[]) => Promise<void>,
) {
  const products = [randomUUID(), randomUUID()].sort();
  const orders = [randomUUID(), randomUUID(), randomUUID()];
  await database.query(
    'INSERT INTO inventory.stock (product_id, available_quantity) VALUES ($1, 5), ($2, 1)',
    products,
  );
  try {
    await operation(products, orders);
  } finally {
    await database.query('DELETE FROM inventory.reservation_items WHERE product_id = ANY($1::uuid[])', [products]);
    await database.query('DELETE FROM inventory.reservations WHERE order_id = ANY($1::uuid[])', [orders]);
    await database.query('DELETE FROM inventory.stock WHERE product_id = ANY($1::uuid[])', [products]);
  }
}

test('concurrent reservations cannot oversell the same stock', async () => {
  await withStock(async ([productId], [first, second]) => {
    const items = [{ productId, quantity: 4 }];
    const results = await Promise.allSettled([
      inventory.reserve(first, items),
      inventory.reserve(second, items),
    ]);
    const successes = results.filter((result) => result.status === 'fulfilled');
    const failures = results.filter((result) => result.status === 'rejected');

    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.ok(isConflict(failures[0].reason));
    assert.deepEqual(await inventory.getStock(productId), {
      productId, availableQuantity: 1, reservedQuantity: 4,
    });
  });
});

test('a failed multi-item reservation rolls back and the order can retry', async () => {
  await withStock(async ([first, second], [orderId]) => {
    await assert.rejects(inventory.reserve(orderId, [
      { productId: first, quantity: 3 },
      { productId: second, quantity: 2 },
    ]), isConflict);
    assert.equal((await inventory.getStock(first)).availableQuantity, 5);

    const reservation = await inventory.reserve(orderId, [{ productId: first, quantity: 3 }]);
    assert.equal(reservation.status, 'RESERVED');
  });
});

test('reservation retries, releases, and commits change stock once', async () => {
  await withStock(async ([productId, secondProduct], [first, second]) => {
    const items = [{ productId, quantity: 3 }, { productId: secondProduct, quantity: 1 }];
    const [reservation, replay] = await Promise.all([
      inventory.reserve(first, items),
      inventory.reserve(first, [...items].reverse()),
    ]);
    assert.equal(replay.id, reservation.id);
    await assert.rejects(inventory.reserve(first, [{ productId, quantity: 2 }]), isConflict);

    await Promise.all([
      inventory.finish(reservation.id, 'RELEASED'),
      inventory.finish(reservation.id, 'RELEASED'),
    ]);
    assert.deepEqual(await inventory.getStock(productId), {
      productId, availableQuantity: 5, reservedQuantity: 0,
    });
    await assert.rejects(inventory.finish(reservation.id, 'COMMITTED'), isConflict);

    const next = await inventory.reserve(second, items);
    await inventory.finish(next.id, 'COMMITTED');
    await inventory.finish(next.id, 'COMMITTED');
    assert.deepEqual(await inventory.getStock(productId), {
      productId, availableQuantity: 2, reservedQuantity: 0,
    });
  });
});
