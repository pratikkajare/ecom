import { BadRequestException } from '@nestjs/common';
import type { ApiBodyOptions } from '@nestjs/swagger';
import type { PaymentOutcome } from '../interfaces/payment.interface';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RecordAttemptDto = {
  orderId: string;
  amountMinor: string;
  currency: string;
  outcome: PaymentOutcome;
};

export function parseRecordAttempt(body: unknown): RecordAttemptDto {
  const attempt = body as Partial<RecordAttemptDto> | null;
  if (!attempt || typeof attempt.orderId !== 'string' || !uuid.test(attempt.orderId) ||
      typeof attempt.amountMinor !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(attempt.amountMinor) ||
      BigInt(attempt.amountMinor) > 9223372036854775807n ||
      typeof attempt.currency !== 'string' || !/^[A-Z]{3}$/.test(attempt.currency) ||
      (attempt.outcome !== 'SUCCESS' && attempt.outcome !== 'FAILURE')) {
    throw new BadRequestException('Provide a valid orderId, amountMinor, currency, and mock outcome');
  }
  const { orderId, amountMinor, currency, outcome } = attempt;
  return { orderId, amountMinor, currency, outcome };
}

export const recordAttemptBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['orderId', 'amountMinor', 'currency', 'outcome'],
    properties: {
      orderId: { type: 'string', format: 'uuid' },
      amountMinor: { type: 'string', example: '59900' },
      currency: { type: 'string', example: 'INR' },
      outcome: { type: 'string', enum: ['SUCCESS', 'FAILURE'] },
    },
  },
};
