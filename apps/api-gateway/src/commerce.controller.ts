import {
  BadGatewayException, BadRequestException, Body, Controller, Get, Headers, HttpCode, HttpException,
  Param, ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiTags } from '@nestjs/swagger';

const catalog = process.env.CATALOG_SERVICE_URL || 'http://127.0.0.1:3002';
const inventory = process.env.INVENTORY_SERVICE_URL || 'http://127.0.0.1:3003';
const orders = process.env.ORDER_SERVICE_URL || 'http://127.0.0.1:3004';

async function forward(origin: string, path: string, query?: URLSearchParams, options?: RequestInit) {
  let response: Response;
  let body: unknown;
  try {
    const url = new URL(path, origin);
    if (query) url.search = query.toString();
    response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(options?.method === 'POST' ? 35000 : 6000),
      redirect: 'error',
    });
    body = await response.json();
  } catch {
    throw new BadGatewayException('Commerce service unavailable');
  }
  if (response.status >= 500 && response.status !== 503) throw new BadGatewayException('Commerce service unavailable');
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null ? body : 'Commerce request failed';
    throw new HttpException(message, response.status);
  }
  return body;
}

@ApiTags('Commerce')
@Controller('api/v1')
export class CommerceController {
  @Get('products')
  listProducts(@Query() query: Record<string, unknown>) {
    const filters = new URLSearchParams();
    for (const key of ['q', 'categoryId', 'limit', 'offset']) {
      const value = query[key];
      if (value === undefined) continue;
      if (typeof value !== 'string') throw new BadRequestException(`${key} must be a single value`);
      filters.set(key, value);
    }
    return forward(catalog, '/api/v1/products', filters);
  }

  @Get('products/:id')
  getProduct(@Param('id', ParseUUIDPipe) id: string) {
    return forward(catalog, `/api/v1/products/${id}`);
  }

  @Get('categories')
  listCategories() {
    return forward(catalog, '/api/v1/categories');
  }

  @Get('inventory/:productId')
  getStock(@Param('productId', ParseUUIDPipe) productId: string) {
    return forward(inventory, `/api/v1/inventory/${productId}`);
  }

  @Post('orders')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({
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
  })
  placeOrder(@Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return forward(orders, '/api/v1/orders', undefined, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key === undefined ? {} : { 'Idempotency-Key': key }) },
      body: JSON.stringify(body),
    });
  }

  @Get('orders')
  listOrders() {
    return forward(orders, '/api/v1/orders');
  }

  @Get('orders/:id')
  getOrder(@Param('id', ParseUUIDPipe) id: string) {
    return forward(orders, `/api/v1/orders/${id}`);
  }

  @Post('orders/:id/payment')
  @HttpCode(200)
  @ApiBody({
    schema: {
      type: 'object', required: ['outcome'], properties: {
        outcome: { type: 'string', enum: ['SUCCESS', 'FAILURE'] },
      },
    },
  })
  mockPayment(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return forward(orders, `/api/v1/orders/${id}/payment`, undefined, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}
