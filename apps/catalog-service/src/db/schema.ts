import { sql } from 'drizzle-orm';
import { check, foreignKey, index, numeric, pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import type { ProductStatus } from '../interfaces/catalog.interface';

const catalog = pgSchema('catalog');

export const categories = catalog.table('categories', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique('categories_name_key'),
});

export const products = catalog.table('products', {
  id: uuid('id').primaryKey(),
  sku: text('sku').notNull().unique('products_sku_key'),
  name: text('name').notNull(),
  description: text('description').notNull(),
  categoryId: uuid('category_id').notNull(),
  price: numeric('price', { precision: 12, scale: 2 }).notNull(),
  currency: text('currency').notNull(),
  status: text('status').$type<ProductStatus>().notNull().default('DRAFT'),
}, (table) => [
  foreignKey({
    name: 'products_category_id_fkey',
    columns: [table.categoryId],
    foreignColumns: [categories.id],
  }),
  check('products_price_check', sql`${table.price} >= 0`),
  check('products_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check('products_status_check', sql`${table.status} IN ('DRAFT', 'ACTIVE', 'ARCHIVED')`),
  index('products_active_name_idx').on(table.name, table.id).where(sql`${table.status} = 'ACTIVE'`),
  index('products_category_idx').on(table.categoryId),
]);
