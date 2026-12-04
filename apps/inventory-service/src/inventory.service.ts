import { ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { FinalStatus, Item, Reservation, Stock } from './interfaces/inventory.interface';

const reservationColumns = 'id, order_id AS "orderId", status';

@Injectable()
export class InventoryService {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  async checkReadiness() {
    let applied: number | null;
    try {
      const result = await this.database.query("SELECT 1 FROM inventory.migrations WHERE name = '002_checkout_rejections.sql'");
      applied = result.rowCount;
    } catch {
      throw new ServiceUnavailableException('Inventory database or schema unavailable');
    }
    if (applied !== 1) throw new ServiceUnavailableException('Inventory checkout migration is pending');
  }

  async getStock(productId: string) {
    const { rows: [stock] } = await this.database.query<Stock>(`
      SELECT product_id AS "productId", available_quantity AS "availableQuantity",
             reserved_quantity AS "reservedQuantity"
      FROM inventory.stock WHERE product_id = $1
    `, [productId]);
    if (!stock) throw new NotFoundException('Stock record not found');
    return stock;
  }

  async setAvailable(productId: string, available: number) {
    const { rows: [stock] } = await this.database.query<Stock>(`
      INSERT INTO inventory.stock (product_id, available_quantity) VALUES ($1, $2)
      ON CONFLICT (product_id) DO UPDATE SET available_quantity = EXCLUDED.available_quantity
      WHERE EXCLUDED.available_quantity::bigint + inventory.stock.reserved_quantity <= 2147483647
      RETURNING product_id AS "productId", available_quantity AS "availableQuantity", reserved_quantity AS "reservedQuantity"
    `, [productId, available]);
    if (!stock) throw new ConflictException('Available and reserved stock exceed the supported total');
    return stock;
  }

  async reserve(orderId: string, requestedItems: Item[], finalizeOnConflict = false) {
    // Keep stock row lock order consistent across reservations and transitions.
    const items = [...requestedItems].sort((a, b) => a.productId.localeCompare(b.productId));
    const reservation = await this.transaction(async (client) => {
      const { rows: [created] } = await client.query<Reservation>(`
        INSERT INTO inventory.reservations (id, order_id)
        VALUES ($1, $2)
        ON CONFLICT (order_id) DO NOTHING
        RETURNING ${reservationColumns}
      `, [randomUUID(), orderId]);

      if (!created) {
        const { rows: [existing] } = await client.query<Reservation>(`
          SELECT ${reservationColumns} FROM inventory.reservations
          WHERE order_id = $1 FOR UPDATE
        `, [orderId]);
        if (existing.status === 'REJECTED') return null;
        const savedItems = await this.getItems(client, existing.id);
        if (savedItems.length !== items.length || savedItems.some((item, i) =>
          item.productId !== items[i].productId || item.quantity !== items[i].quantity
        )) {
          throw new ConflictException('This order already has a reservation with different items');
        }
        return { ...existing, items: savedItems };
      }

      if (finalizeOnConflict) await client.query('SAVEPOINT reserve_items');
      for (const item of items) {
        const { rowCount } = await client.query(`
          UPDATE inventory.stock
          SET available_quantity = available_quantity - $2, reserved_quantity = reserved_quantity + $2
          WHERE product_id = $1 AND available_quantity >= $2
        `, [item.productId, item.quantity]);
        if (rowCount !== 1) {
          if (!finalizeOnConflict) throw new ConflictException(`Insufficient stock for product ${item.productId}`);
          // Keep the rejection so a delayed retry can never reserve stock for this order.
          await client.query('ROLLBACK TO SAVEPOINT reserve_items');
          await client.query("UPDATE inventory.reservations SET status = 'REJECTED' WHERE id = $1", [created.id]);
          return null;
        }

        await client.query(`
          INSERT INTO inventory.reservation_items (reservation_id, product_id, quantity)
          VALUES ($1, $2, $3)
        `, [created.id, item.productId, item.quantity]);
      }
      return { ...created, items };
    });
    if (!reservation) throw new ConflictException('Insufficient stock for this order');
    return reservation;
  }

  finish(id: string, status: FinalStatus) {
    return this.transaction(async (client) => {
      const { rows: [reservation] } = await client.query<Reservation>(`
        SELECT ${reservationColumns} FROM inventory.reservations WHERE id = $1 FOR UPDATE
      `, [id]);
      if (!reservation) throw new NotFoundException('Reservation not found');
      if (reservation.status !== 'RESERVED' && reservation.status !== status) {
        throw new ConflictException(`Reservation is already ${reservation.status.toLowerCase()}`);
      }

      const items = await this.getItems(client, id);
      if (reservation.status === status) return { ...reservation, items };

      for (const item of items) {
        const { rowCount } = await client.query(`
          UPDATE inventory.stock
          SET reserved_quantity = reserved_quantity - $2, available_quantity = available_quantity + $3
          WHERE product_id = $1 AND reserved_quantity >= $2
        `, [item.productId, item.quantity, status === 'RELEASED' ? item.quantity : 0]);
        if (rowCount !== 1) throw new Error('Reservation stock balance is inconsistent');
      }

      await client.query('UPDATE inventory.reservations SET status = $2 WHERE id = $1', [id, status]);
      return { ...reservation, status, items };
    });
  }

  private async getItems(client: PoolClient, id: string) {
    const { rows } = await client.query<Item>(`
      SELECT product_id AS "productId", quantity FROM inventory.reservation_items
      WHERE reservation_id = $1 ORDER BY product_id
    `, [id]);
    return rows;
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.database.connect();
    let discard = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true; });
      throw error;
    } finally {
      client.release(discard);
    }
  }
}
