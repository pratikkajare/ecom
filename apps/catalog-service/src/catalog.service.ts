import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, or, sql } from 'drizzle-orm';
import { CATALOG_DATABASE, type CatalogDatabase } from './db/catalog.database';
import { categories, products } from './db/schema';
import type { CatalogQueryDto } from './dto/catalog-query.dto';
import type { Category, Product } from './interfaces/catalog.interface';

@Injectable()
export class CatalogService {
  constructor(@Inject(CATALOG_DATABASE) private readonly database: CatalogDatabase) {}

  async checkReadiness() {
    try {
      await this.database.select({ id: products.id }).from(products).limit(1);
    } catch {
      throw new ServiceUnavailableException('Catalog database or schema unavailable');
    }
  }

  async listProducts({ limit, offset, q, categoryId }: CatalogQueryDto) {
    const search = q?.trim();
    const rows = await this.selectProducts()
      .where(and(
        eq(products.status, 'ACTIVE'),
        categoryId ? eq(products.categoryId, categoryId) : undefined,
        search ? or(
          sql`strpos(lower(${products.name}), lower(${search})) > 0`,
          sql`strpos(lower(${products.sku}), lower(${search})) > 0`,
        ) : undefined,
      ))
      .orderBy(products.name, products.id)
      .limit(limit + 1)
      .offset(offset);

    return { items: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit };
  }

  async getProduct(id: string): Promise<Product> {
    const [product] = await this.selectProducts()
      .where(and(eq(products.status, 'ACTIVE'), eq(products.id, id)));
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  async listCategories(): Promise<{ items: Category[] }> {
    const items = await this.database.select({ id: categories.id, name: categories.name })
      .from(categories)
      .orderBy(categories.name, categories.id);
    return { items };
  }

  private selectProducts() {
    return this.database.select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      description: products.description,
      price: products.price,
      currency: products.currency,
      categoryId: products.categoryId,
      categoryName: categories.name,
    }).from(products).innerJoin(categories, eq(categories.id, products.categoryId));
  }
}
