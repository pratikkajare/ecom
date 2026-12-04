import { BadRequestException } from '@nestjs/common';
import type { ApiBodyOptions } from '@nestjs/swagger';
import type { Outcome } from '../interfaces/order.interface';

export type MockPaymentDto = {
  outcome: Outcome;
};

export function parseMockPayment(body: unknown): MockPaymentDto {
  const outcome = (body as { outcome?: unknown } | null)?.outcome;
  if (outcome !== 'SUCCESS' && outcome !== 'FAILURE') {
    throw new BadRequestException('Mock payment outcome must be SUCCESS or FAILURE');
  }
  return { outcome };
}

export const mockPaymentBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['outcome'],
    properties: { outcome: { type: 'string', enum: ['SUCCESS', 'FAILURE'] } },
  },
};
