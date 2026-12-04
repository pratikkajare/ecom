import { BadRequestException } from '@nestjs/common';
import type { ApiBodyOptions } from '@nestjs/swagger';
import type { RequestedItem } from '../interfaces/order.interface';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseItems(body: unknown): RequestedItem[] {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 20) {
    throw new BadRequestException('items must contain between 1 and 20 products');
  }
  const seen = new Set<string>();
  return items.map((item: Partial<RequestedItem> | null) => {
    if (!item || typeof item.productId !== 'string' || !uuid.test(item.productId) ||
        typeof item.quantity !== 'number' || !Number.isInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > 2147483647) {
      throw new BadRequestException('Each item needs a product UUID and a positive integer quantity');
    }
    const productId = item.productId.toLowerCase();
    if (seen.has(productId)) throw new BadRequestException('Each product may appear only once in an order');
    seen.add(productId);
    return { productId, quantity: item.quantity };
  }).sort((a, b) => a.productId.localeCompare(b.productId));
}

export type PlaceOrderDto = {
  key: string;
  items: RequestedItem[];
};

export function parsePlaceOrder(key: unknown, body: unknown): PlaceOrderDto {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) {
    throw new BadRequestException('Provide an Idempotency-Key of 1 to 128 letters, digits, dots, underscores, colons or hyphens');
  }
  return { key, items: parseItems(body) };
}

export const placeOrderBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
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
