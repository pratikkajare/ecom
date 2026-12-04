import {
  ConflictException, Inject, Injectable, NotFoundException,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';
import { parseMockPaymentWebhook } from './dto/mock-payment-webhook.dto';
import type { RefundDto } from './dto/refund.dto';
import type { CapturedAttempt, Refund } from './interfaces/payment.interface';

const refundFields = 'id, amount_minor::text AS "amountMinor", created_at AS "createdAt"';

@Injectable()
export class PaymentEventsService {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  async checkReadiness() {
    try {
      await this.database.query('SELECT 1 FROM payments.outbox LIMIT 1');
    } catch {
      throw new ServiceUnavailableException('Payment database or schema unavailable');
    }
  }

  async webhook(rawBody?: Buffer, signature?: string) {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) throw new ServiceUnavailableException('Payment webhook secret is not configured');
    const match = signature?.match(/^t=(\d{10}),v1=([a-f0-9]{64})$/);
    if (!rawBody || !match || Math.abs(Date.now() / 1000 - Number(match[1])) > 300) {
      throw new UnauthorizedException('Invalid or expired payment signature');
    }
    const expected = createHmac('sha256', secret).update(match[1] + '.').update(rawBody).digest();
    if (!timingSafeEqual(expected, Buffer.from(match[2], 'hex'))) throw new UnauthorizedException('Invalid payment signature');

    const event = parseMockPaymentWebhook(JSON.parse(rawBody.toString('utf8')));
    const payload = { type: 'payment.outcome', eventId: event.eventId, orderId: event.orderId, outcome: event.outcome };
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const { rowCount } = await this.database.query(`
      WITH recorded AS (
        INSERT INTO payments.webhook_events (id, payload_hash) VALUES ($1, $2)
        ON CONFLICT (id) DO NOTHING RETURNING id
      )
      INSERT INTO payments.outbox (id, payload) SELECT id, $3 FROM recorded
    `, [event.eventId, hash, JSON.stringify(payload)]);
    if (!rowCount) {
      const { rows: [existing] } = await this.database.query('SELECT payload_hash FROM payments.webhook_events WHERE id = $1', [event.eventId]);
      if (existing.payload_hash !== hash) throw new ConflictException('Event ID has a different payload');
    }
    return { accepted: true, duplicate: !rowCount };
  }

  async listRefunds(orderId: string) {
    const { rows } = await this.database.query<Refund>(`
      SELECT r.id, r.amount_minor::text AS "amountMinor", r.created_at AS "createdAt"
      FROM payments.refunds r JOIN payments.attempts a ON a.id = r.attempt_id
      WHERE a.order_id = $1 ORDER BY r.created_at, r.id
    `, [orderId]);
    return { items: rows };
  }

  async refund(orderId: string, customerId: string | undefined, { key, amountMinor }: RefundDto) {
    const client = await this.database.connect();
    let discard = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const { rows: [attempt] } = await client.query<CapturedAttempt>(
        "SELECT id, amount_minor FROM payments.attempts WHERE order_id = $1 AND outcome = 'SUCCESS' FOR UPDATE",
        [orderId],
      );
      if (!attempt) throw new NotFoundException('Captured payment not found');
      const { rows: [existing] } = await client.query<Refund>(`
        SELECT ${refundFields} FROM payments.refunds WHERE attempt_id = $1 AND idempotency_key = $2
      `, [attempt.id, key]);
      if (existing) {
        if (existing.amountMinor !== amountMinor) throw new ConflictException('Refund key has a different amount');
        await client.query('COMMIT');
        return existing;
      }
      const { rows: [balance] } = await client.query(
        'SELECT COALESCE(sum(amount_minor), 0)::text AS refunded FROM payments.refunds WHERE attempt_id = $1',
        [attempt.id],
      );
      if (BigInt(balance.refunded) + BigInt(amountMinor) > BigInt(attempt.amount_minor)) {
        throw new ConflictException('Refund would exceed the captured payment');
      }
      const { rows: [created] } = await client.query<Refund>(`
        INSERT INTO payments.refunds (id, attempt_id, idempotency_key, amount_minor)
        VALUES ($1, $2, $3, $4) RETURNING ${refundFields}
      `, [randomUUID(), attempt.id, key, amountMinor]);
      if (customerId) {
        const payload = { type: 'order.refunded', eventId: created.id, orderId, customerId, amountMinor };
        await client.query('INSERT INTO payments.outbox (id, payload) VALUES ($1, $2)', [created.id, JSON.stringify(payload)]);
      }
      await client.query('COMMIT');
      return created;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true; });
      throw error;
    } finally {
      client.release(discard);
    }
  }
}
