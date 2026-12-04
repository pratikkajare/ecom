import { BadRequestException } from '@nestjs/common';
import type { Outcome } from '../interfaces/order.interface';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type PaymentOutcomeEventDto = {
  type: 'payment.outcome';
  orderId: string;
  outcome: Outcome;
};

export function parsePaymentOutcomeEvent(input: unknown): PaymentOutcomeEventDto {
  const event = input as { type?: unknown; orderId?: unknown; outcome?: unknown } | null;
  if (event?.type !== 'payment.outcome' || typeof event.orderId !== 'string' || !uuid.test(event.orderId) ||
      (event.outcome !== 'SUCCESS' && event.outcome !== 'FAILURE')) {
    throw new BadRequestException('Invalid payment outcome event');
  }
  return { type: event.type, orderId: event.orderId, outcome: event.outcome };
}
