import { BadRequestException } from '@nestjs/common';

export type CatalogQueryDto = {
  limit: number;
  offset: number;
  q?: string;
  categoryId?: string;
};

export function parseCatalogQuery(limit: number, offset: number, q: unknown, categoryId?: string): CatalogQueryDto {
  if (limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new BadRequestException('Use a limit of 1–100 and a nonnegative integer offset');
  }
  if (q !== undefined && (typeof q !== 'string' || q.length > 100)) {
    throw new BadRequestException('q must be a string of up to 100 characters');
  }
  return { limit, offset, q, categoryId };
}
