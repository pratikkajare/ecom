import { BadRequestException } from '@nestjs/common';

export type SetStockDto = {
  availableQuantity: number;
};

export function parseSetStock(body: unknown): SetStockDto {
  const availableQuantity = (body as { availableQuantity?: unknown } | null)?.availableQuantity;
  if (typeof availableQuantity !== 'number' || !Number.isInteger(availableQuantity) || availableQuantity < 0 || availableQuantity > 2147483647) {
    throw new BadRequestException('Provide a nonnegative integer availableQuantity');
  }
  return { availableQuantity };
}
