import type { ApiBodyOptions } from '@nestjs/swagger';

export const placeOrderBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          required: ['productId', 'quantity'],
          properties: {
            productId: { type: 'string', format: 'uuid' },
            quantity: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
  },
};

export const mockPaymentBody: ApiBodyOptions = {
  schema: {
    type: 'object', required: ['outcome'], properties: {
      outcome: { type: 'string', enum: ['SUCCESS', 'FAILURE'] },
    },
  },
};
