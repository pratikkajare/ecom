import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DrizzleQueryError, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { CATALOG_DATABASE, type CatalogDatabase } from './db/catalog.database';
import { products } from './db/schema';
import type { SaveProductDto } from './dto/save-product.dto';
import type { AdminProduct } from './interfaces/catalog.interface';

const productFields = {
  id: products.id,
  sku: products.sku,
  name: products.name,
  description: products.description,
  categoryId: products.categoryId,
  price: products.price,
  currency: products.currency,
  status: products.status,
};

@Injectable()
export class CatalogAdminService {
  constructor(@Inject(CATALOG_DATABASE) private readonly database: CatalogDatabase) {}

  async list(): Promise<{ items: AdminProduct[] }> {
    const items = await this.database.select(productFields).from(products)
      .orderBy(products.name, products.id)
      .limit(100);
    return { items };
  }

  async get(id: string): Promise<AdminProduct> {
    const [product] = await this.database.select(productFields).from(products).where(eq(products.id, id));
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  create(product: SaveProductDto) {
    return this.write(this.database.insert(products).values({ ...product, id: randomUUID() }).returning(productFields));
  }

  update(id: string, product: SaveProductDto) {
    return this.write(this.database.update(products).set(product).where(eq(products.id, id)).returning(productFields));
  }

  private async write(query: PromiseLike<AdminProduct[]>): Promise<AdminProduct> {
    try {
      const [product] = await query;
      if (!product) throw new NotFoundException('Product not found');
      return product;
    } catch (error) {
      const cause = error instanceof DrizzleQueryError ? error.cause : error;
      const code = (cause as { code?: string } | undefined)?.code;
      if (code === '23505') throw new ConflictException('This SKU already exists');
      if (code === '23503') throw new BadRequestException('Category does not exist');
      throw error;
    }
  }
}
