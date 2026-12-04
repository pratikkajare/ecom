import { BadRequestException } from '@nestjs/common';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

type EventIds = {
  eventId: string;
  orderId: string;
  customerId: string;
};

export type NotificationEventDto = EventIds & (
  | { type: 'order.status'; status: 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED' }
  | { type: 'order.refunded'; amountMinor: string }
);

export function parseNotificationEvent(input: unknown): NotificationEventDto {
  const event = input as Record<string, unknown> | null;
  const { type, eventId, orderId, customerId, status, amountMinor } = event ?? {};
  if (typeof eventId !== 'string' || !uuid.test(eventId) ||
      typeof orderId !== 'string' || !uuid.test(orderId) ||
      typeof customerId !== 'string' || !uuid.test(customerId)) {
    throw new BadRequestException('Invalid notification event');
  }
  if (type === 'order.status' && (status === 'CONFIRMED' || status === 'PAYMENT_FAILED' || status === 'EXPIRED')) {
    return { type, eventId, orderId, customerId, status };
  }
  if (type === 'order.refunded' && typeof amountMinor === 'string' && /^[1-9]\d{0,18}$/.test(amountMinor)) {
    return { type, eventId, orderId, customerId, amountMinor };
  }
  throw new BadRequestException('Unsupported notification event');
}
