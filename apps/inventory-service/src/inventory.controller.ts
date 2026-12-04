import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { InventoryService } from './inventory.service';
import { parseReservation, reserveInventoryBody } from './dto/reserve-inventory.dto';
import { parseSetStock } from './dto/set-stock.dto';

@ApiTags('Inventory')
@Controller()
export class InventoryController {
  constructor(@Inject(InventoryService) private readonly inventory: InventoryService) {}

  @Get('api/v1/inventory/:productId')
  getStock(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.inventory.getStock(productId);
  }

  @Put('admin/inventory/:productId')
  setStock(@Param('productId', ParseUUIDPipe) productId: string, @Body() body: unknown) {
    const { availableQuantity } = parseSetStock(body);
    return this.inventory.setAvailable(productId, availableQuantity);
  }

  @Post('reservations')
  @ApiBody(reserveInventoryBody)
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
