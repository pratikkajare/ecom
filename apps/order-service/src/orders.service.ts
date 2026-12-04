import {
  BadRequestException, ConflictException, HttpException, Inject, Injectable, Logger,
  NotFoundException, OnApplicationBootstrap, OnApplicationShutdown, ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { requestHeaders } from '@ecom/runtime';
import { parsePaymentOutcomeEvent } from './dto/payment-outcome-event.dto';
import type { CatalogProduct, Order, OrderItem, Outcome, RequestedItem } from './interfaces/order.interface';

const demoCustomer = 'demo';
const columns = `
  id, customer_id AS "customerId", request_hash AS "requestHash", items, amount_minor::text AS "amountMinor", currency, status,
  reservation_id AS "reservationId", payment_id AS "paymentId", payment_decision AS "paymentDecision",
  expires_at AS "expiresAt", created_at AS "createdAt"
`;

function toMinorUnits(price: string) {
  if (typeof price !== 'string' || !/^\d+\.\d{2}$/.test(price)) {
    throw new ServiceUnavailableException('Catalog returned an invalid price');
  }
  return BigInt(price.replace('.', ''));
}

function view(order: Order) {
  const amount = order.amountMinor.padStart(3, '0');
  return {
    id: order.id,
    status: order.status,
    items: order.items,
    total: `${amount.slice(0, -2)}.${amount.slice(-2)}`,
    currency: order.currency,
    expiresAt: order.expiresAt,
    createdAt: order.createdAt,
    paymentId: order.paymentId,
  };
}

class UpstreamRejection extends Error {
  constructor(readonly status: number) {
    super(`Upstream rejected the request with HTTP ${status}`);
  }
}

async function request<T>(origin: string, path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, origin), {
      ...(body === undefined ? {} : {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      headers: { ...requestHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ServiceUnavailableException('A checkout service is unavailable. Retry the same request.');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status < 500) throw new UpstreamRejection(response.status);
    throw new ServiceUnavailableException('A checkout service is unavailable. Retry the same request.');
  }
  try {
    return await response.json() as T;
  } catch {
    throw new ServiceUnavailableException('A checkout service returned an invalid response. Retry the same request.');
  }
}

@Injectable()
export class OrdersService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly catalog = process.env.CATALOG_SERVICE_URL || 'http://127.0.0.1:3002';
  private readonly inventory = process.env.INVENTORY_SERVICE_URL || 'http://127.0.0.1:3003';
  private readonly payment = process.env.PAYMENT_SERVICE_URL || 'http://127.0.0.1:3005';
  private readonly paymentWindow = Number(process.env.ORDER_PAYMENT_WINDOW_SECONDS ?? 900);
  private readonly logger = new Logger(OrdersService.name);
  private timer?: NodeJS.Timeout;
  private recovering = false;

  constructor(@Inject(Pool) private readonly database: Pool) {
    if (!Number.isInteger(this.paymentWindow) || this.paymentWindow < 1 || this.paymentWindow > 86400) {
      throw new Error('ORDER_PAYMENT_WINDOW_SECONDS must be an integer between 1 and 86400');
    }
  }

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.recover(), 5000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async checkReadiness() {
    try {
      await this.database.query('SELECT 1 FROM orders.outbox LIMIT 1');
    } catch {
      throw new ServiceUnavailableException('Order database or schema unavailable');
    }
  }

  async place(key: string, requested: RequestedItem[], customer = demoCustomer) {
    const requestHash = createHash('sha256').update(JSON.stringify(requested)).digest('hex');
    let order = await this.findByKey(key, customer);
    if (!order) {
      const quote = await this.quote(requested);
      const { rows: [created] } = await this.database.query<Order>(`
        INSERT INTO orders.orders (id, customer_id, idempotency_key, request_hash, items, amount_minor, currency, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp() + $8 * interval '1 second')
        ON CONFLICT (customer_id, idempotency_key) DO NOTHING
        RETURNING ${columns}
      `, [randomUUID(), customer, key, requestHash, JSON.stringify(quote.items), quote.amount, quote.currency, this.paymentWindow]);
      order = created ?? await this.findByKey(key, customer);
    }
    if (!order) throw new ServiceUnavailableException('Order could not be loaded. Retry the same request.');
    if (order.requestHash !== requestHash) {
      throw new ConflictException('This Idempotency-Key was already used with different items');
    }
    if (order.status === 'RESERVING') order = await this.reserve(order);
    if (order.status === 'OUT_OF_STOCK') {
      throw new ConflictException({ message: 'Insufficient stock for this order', orderId: order.id, status: order.status });
    }
    return view(order);
  }

  async list(customer: string | null = demoCustomer) {
    const { rows } = await this.database.query<Order>(`
      SELECT ${columns} FROM orders.orders WHERE ($1::text IS NULL OR customer_id = $1) ORDER BY created_at DESC, id LIMIT 50
    `, [customer]);
    return { items: rows.map(view) };
  }

  async get(id: string, customer: string | null = demoCustomer) {
    return view(await this.find(id, customer));
  }

  async getForAdmin(id: string) {
    const order = await this.find(id);
    return { ...view(order), customerId: order.customerId };
  }

  async pay(id: string, outcome: Outcome, customer: string | null = demoCustomer) {
    let order = await this.claimDecision(id, outcome, customer);
    if (order.paymentDecision === 'EXPIRE') {
      order = await this.complete(order);
      throw new ConflictException({ message: 'Payment window expired', orderId: order.id, status: order.status });
    }
    if (!order.paymentDecision) throw new ConflictException('Order is not ready for payment');
    if (order.paymentDecision !== outcome) throw new ConflictException('Order already has a different payment outcome');
    return view(await this.complete(order));
  }

  async receivePaymentOutcome(input: unknown) {
    const event = parsePaymentOutcomeEvent(input);
    try {
      await this.pay(event.orderId, event.outcome, null);
    } catch (error) {
      // An expired or already decided order has no more action for this event.
      if ((error as { getStatus?: () => number }).getStatus?.() !== 409) throw error;
      const current = await this.get(event.orderId, null);
      if (current.status === 'RESERVING') throw error;
    }
    return { handled: true };
  }

  private async quote(requested: RequestedItem[]) {
    const products = await Promise.all(requested.map(async ({ productId }) => {
      try {
        return await request<CatalogProduct>(this.catalog, `/api/v1/products/${productId}`);
      } catch (error) {
        if (error instanceof UpstreamRejection && error.status === 404) {
          throw new BadRequestException(`Product ${productId} is unavailable`);
        }
        throw error;
      }
    }));
    const currency = products[0].currency;
    if (products.some((product) => product.currency !== currency)) {
      throw new BadRequestException('All items must use the same currency');
    }
    const items = requested.map((item, index) => ({
      ...item,
      name: products[index].name,
      sku: products[index].sku,
      unitPrice: products[index].price,
    }));
    const total = items.reduce((sum, item) => sum + toMinorUnits(item.unitPrice) * BigInt(item.quantity), 0n);
    if (total > 9223372036854775807n) throw new BadRequestException('Order total exceeds the supported amount');
    return { items, amount: total.toString(), currency };
  }

  private async findByKey(key: string, customer: string) {
    const { rows: [order] } = await this.database.query<Order>(`
      SELECT ${columns} FROM orders.orders WHERE customer_id = $1 AND idempotency_key = $2
    `, [customer, key]);
    return order as Order | undefined;
  }

  private async find(id: string, customer: string | null = null) {
    const { rows: [order] } = await this.database.query<Order>(`
      SELECT ${columns} FROM orders.orders WHERE id = $1 AND ($2::text IS NULL OR customer_id = $2)
    `, [id, customer]);
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async reserve(order: Order) {
    let reservation: { id: string };
    try {
      const items = order.items.map(({ productId, quantity }) => ({ productId, quantity }));
      reservation = await request(this.inventory, '/reservations', {
        orderId: order.id, items, finalizeOnConflict: true,
      });
    } catch (error) {
      if (!(error instanceof UpstreamRejection) || error.status !== 409) throw error;
      const { rows: [rejected] } = await this.database.query<Order>(`
        UPDATE orders.orders SET status = 'OUT_OF_STOCK', updated_at = now()
        WHERE id = $1 AND status = 'RESERVING' RETURNING ${columns}
      `, [order.id]);
      return rejected ?? this.find(order.id);
    }

    const { rows: [reserved] } = await this.database.query<Order>(`
      UPDATE orders.orders SET status = 'PENDING_PAYMENT', reservation_id = $2,
        expires_at = COALESCE(expires_at, created_at + $3 * interval '1 second'),
        next_attempt_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'RESERVING' RETURNING ${columns}
    `, [order.id, reservation.id, this.paymentWindow]);
    if (!reserved) return this.find(order.id);
    return this.complete(await this.claimDecision(reserved.id, null));
  }

  private async claimDecision(id: string, outcome: Outcome | null, customer: string | null = null) {
    // Record one decision before contacting payment or inventory so all retries agree.
    const { rows: [claimed] } = await this.database.query<Order>(`
      UPDATE orders.orders SET status = 'PROCESSING_PAYMENT',
        payment_decision = CASE
          WHEN $2::text IS NULL OR expires_at <= clock_timestamp() THEN 'EXPIRE' ELSE $2 END,
        updated_at = now(), next_attempt_at = now()
      WHERE id = $1 AND ($3::text IS NULL OR customer_id = $3) AND status = 'PENDING_PAYMENT'
        AND ($2::text IS NOT NULL OR expires_at <= clock_timestamp())
      RETURNING ${columns}
    `, [id, outcome, customer]);
    return claimed ?? this.find(id, customer);
  }

  private async complete(order: Order) {
    if (order.status !== 'PROCESSING_PAYMENT') return order;
    const decision = order.paymentDecision;
    if (!decision || !order.reservationId) throw new Error('Order has no payment decision or reservation');
    let paymentId: string | null = null;
    if (decision !== 'EXPIRE') {
      const attempt = await request<{ id: string }>(this.payment, '/attempts', {
        orderId: order.id, amountMinor: order.amountMinor, currency: order.currency, outcome: decision,
      });
      paymentId = attempt.id;
    }

    const transition = decision === 'SUCCESS' ? 'commit' : 'release';
    await request(this.inventory, `/reservations/${order.reservationId}/${transition}`, {});
    const status = decision === 'SUCCESS' ? 'CONFIRMED' : decision === 'FAILURE' ? 'PAYMENT_FAILED' : 'EXPIRED';
    const { rows: [completed] } = await this.database.query<Order>(`
      WITH transitioned AS (
        UPDATE orders.orders SET status = $2, payment_id = $3, updated_at = now()
        WHERE id = $1 AND status = 'PROCESSING_PAYMENT' RETURNING *
      ), queued AS (
        INSERT INTO orders.outbox (id, payload)
        SELECT id, jsonb_build_object('type', 'order.status', 'eventId', id, 'orderId', id,
          'customerId', customer_id, 'status', status)
        FROM transitioned WHERE customer_id <> 'demo'
        RETURNING id
      )
      SELECT ${columns} FROM transitioned
    `, [order.id, status, paymentId]);
    return completed ?? this.find(order.id);
  }

  async recover() {
    if (this.recovering) return;
    this.recovering = true;
    try {
      // Move a bounded batch to the back of the retry queue, even if a dependency is down.
      const { rows } = await this.database.query<Order>(`
        UPDATE orders.orders SET next_attempt_at = now() + interval '15 seconds'
        WHERE id IN (
          SELECT id FROM orders.orders
          WHERE next_attempt_at <= now() AND (
            status IN ('RESERVING', 'PROCESSING_PAYMENT') OR
            (status = 'PENDING_PAYMENT' AND expires_at <= now())
          )
          ORDER BY next_attempt_at, id LIMIT 5 FOR UPDATE SKIP LOCKED
        )
        RETURNING ${columns}
      `);
      await Promise.all(rows.map(async (order) => {
        try {
          if (order.status === 'RESERVING') {
            await this.reserve(order);
          } else {
            await this.complete(order.status === 'PENDING_PAYMENT' ? await this.claimDecision(order.id, null) : order);
          }
        } catch (error) {
          const detail = error instanceof HttpException ? `HTTP ${error.getStatus()}` : 'operation failed';
          this.logger.warn(`Order ${order.id} will retry: ${detail}`);
        }
      }));
    } catch {
      this.logger.warn('Order recovery could not read pending orders');
    } finally {
      this.recovering = false;
    }
  }
}
