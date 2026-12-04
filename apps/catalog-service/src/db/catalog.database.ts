import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';

export const CATALOG_DATABASE = Symbol('CATALOG_DATABASE');

export function createCatalogDatabase(pool: Pool) {
  return drizzle({ client: pool });
}

export type CatalogDatabase = ReturnType<typeof createCatalogDatabase>;
