import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { InventoryService, type Item } from './inventory.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseReservation(body: unknown): { orderId: string; items: Item[]; finalizeOnConflict: boolean } {
  if (!isRecord(body) || typeof body.orderId !== 'string' || !uuid.test(body.orderId)) {
    throw new BadRequestException('orderId must be a UUID');
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) {
    throw new BadRequestException('items must contain 1–100 products');
  }
  if (body.finalizeOnConflict !== undefined && typeof body.finalizeOnConflict !== 'boolean') {
    throw new BadRequestException('finalizeOnConflict must be a boolean');
  }

  const seen = new Set<string>();
  const items = body.items.map((item: unknown) => {
    if (!isRecord(item) || typeof item.productId !== 'string' || !uuid.test(item.productId) ||
        typeof item.quantity !== 'number' || !Number.isInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > 2147483647) {
      throw new BadRequestException('Each item needs a product UUID and a positive integer quantity');
    }
    const productId = item.productId.toLowerCase();
    if (seen.has(productId)) throw new BadRequestException('Each product may appear only once in a reservation');
    seen.add(productId);
    return { productId, quantity: item.quantity };
  });
  return { orderId: body.orderId.toLowerCase(), items, finalizeOnConflict: body.finalizeOnConflict === true };
}

@ApiTags('Inventory')
@Controller()
export class InventoryController {
  constructor(@Inject(InventoryService) private readonly inventory: InventoryService) {}

  @Get('api/v1/inventory/:productId')
  getStock(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.inventory.getStock(productId);
  }

  @Post('reservations')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['orderId', 'items'],
      properties: {
        orderId: { type: 'string', format: 'uuid' },
        finalizeOnConflict: { type: 'boolean', default: false },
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
  reserve(@Body() body: unknown) {
    const { orderId, items, finalizeOnConflict } = parseReservation(body);
    return this.inventory.reserve(orderId, items, finalizeOnConflict);
  }

  @Post('reservations/:id/commit')
  @HttpCode(200)
  commit(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.finish(id, 'COMMITTED');
  }

  @Post('reservations/:id/release')
  @HttpCode(200)
  release(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.finish(id, 'RELEASED');
  }
}
