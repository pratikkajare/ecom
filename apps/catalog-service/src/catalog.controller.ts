import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { Pool } from 'pg';

interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  price: string;
  currency: string;
}

const activeProducts = `
  SELECT p.id, p.sku, p.name, p.description, p.price, p.currency,
         c.id AS "categoryId", c.name AS "categoryName"
    FROM catalog.products p
    JOIN catalog.categories c ON c.id = p.category_id
   WHERE p.status = 'ACTIVE'
`;

@ApiTags('Catalog')
@Controller('api/v1')
export class CatalogController {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  @Get('products')
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'categoryId', required: false, type: String })
  async listProducts(
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('q') q: unknown,
    @Query('categoryId', new ParseUUIDPipe({ optional: true })) categoryId?: string,
  ) {
    if (limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      throw new BadRequestException('Use a limit of 1–100 and a nonnegative integer offset');
    }
    if (q !== undefined && (typeof q !== 'string' || q.length > 100)) {
      throw new BadRequestException('q must be a string of up to 100 characters');
    }

    const { rows } = await this.database.query<Product>(`
      ${activeProducts}
        AND ($1::uuid IS NULL OR p.category_id = $1)
        AND ($2::text IS NULL OR
             strpos(lower(p.name), lower($2)) > 0 OR strpos(lower(p.sku), lower($2)) > 0)
      ORDER BY p.name, p.id
      LIMIT $3 OFFSET $4
    `, [categoryId ?? null, q?.trim() || null, limit + 1, offset]);

    return { items: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit };
  }

  @Get('products/:id')
  async getProduct(@Param('id', ParseUUIDPipe) id: string) {
    const { rows: [product] } = await this.database.query<Product>(
      `${activeProducts} AND p.id = $1`, [id],
    );
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  @Get('categories')
  async listCategories() {
    const { rows } = await this.database.query<{ id: string; name: string }>(
      'SELECT id, name FROM catalog.categories ORDER BY name, id',
    );
    return { items: rows };
  }
}
