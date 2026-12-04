import { BadRequestException } from '@nestjs/common';
import type { PaymentOutcome } from '../interfaces/payment.interface';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export type MockPaymentWebhookDto = {
  eventId: string;
  orderId: string;
  outcome: PaymentOutcome;
};

export function parseMockPaymentWebhook(body: unknown): MockPaymentWebhookDto {
  const event = body as Partial<MockPaymentWebhookDto> | null;
  if (typeof event?.eventId !== 'string' || !uuid.test(event.eventId) ||
      typeof event.orderId !== 'string' || !uuid.test(event.orderId) ||
      (event.outcome !== 'SUCCESS' && event.outcome !== 'FAILURE')) {
    throw new BadRequestException('Provide an eventId, orderId, and mock payment outcome');
  }
  const { eventId, orderId, outcome } = event;
  return { eventId, orderId, outcome };
}
