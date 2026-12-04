import { BadRequestException } from '@nestjs/common';
import type { ProductStatus } from '../interfaces/catalog.interface';

export type SaveProductDto = {
  sku: string;
  name: string;
  description: string;
  price: string;
  currency: string;
  categoryId: string;
  status: ProductStatus;
};

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function parseSaveProduct(body: unknown): SaveProductDto {
  const input = body as Record<string, unknown> | null;
  const { sku, name, description, categoryId, price, currency, status = 'ACTIVE' } = input ?? {};
  if (typeof sku !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(sku) ||
      typeof name !== 'string' || !name.trim() || name.length > 140 ||
      typeof description !== 'string' || description.length > 2000 ||
      typeof categoryId !== 'string' || !uuid.test(categoryId) ||
      typeof price !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(price) ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) ||
      (status !== 'ACTIVE' && status !== 'DRAFT' && status !== 'ARCHIVED')) {
    throw new BadRequestException('Provide a SKU, name, description, category, decimal price, currency, and product status');
  }
  return { sku, name: name.trim(), description, categoryId, price, currency, status };
}
