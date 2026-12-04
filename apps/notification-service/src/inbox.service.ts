import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';
import { parseNotificationEvent } from './dto/notification-event.dto';
import type { Notification } from './interfaces/notification.interface';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const statusMessages = {
  CONFIRMED: 'Your order is confirmed.',
  PAYMENT_FAILED: 'Payment failed and your reservation was released.',
  EXPIRED: 'Your payment window expired and your reservation was released.',
};

@Injectable()
export class Inbox {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  async checkReadiness() {
    try {
      await this.database.query('SELECT 1 FROM notifications.inbox LIMIT 1');
    } catch {
      throw new ServiceUnavailableException('Notification database or schema unavailable');
    }
  }

  async receive(input: unknown) {
    const event = parseNotificationEvent(input);
    const message = event.type === 'order.status'
      ? statusMessages[event.status] : 'A refund was issued for your order.';
    await this.database.query(`
      INSERT INTO notifications.inbox (event_id, customer_id, order_id, message)
      VALUES ($1, $2, $3, $4) ON CONFLICT (event_id) DO NOTHING
    `, [event.eventId, event.customerId, event.orderId, message]);
    return { handled: true };
  }

  async list(customer: string | undefined) {
    if (!customer || !uuid.test(customer)) throw new BadRequestException('Customer is required');
    const { rows } = await this.database.query<Notification>(`
      SELECT event_id AS id, order_id AS "orderId", message, created_at AS "createdAt"
      FROM notifications.inbox WHERE customer_id = $1 ORDER BY created_at DESC, event_id LIMIT 50
    `, [customer]);
    return { items: rows };
  }
}
