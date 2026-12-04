import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RawBodyRequest } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { CommerceService } from './commerce.service';
import { mockPaymentBody, placeOrderBody } from './dto/checkout.dto';

@ApiTags('Commerce')
@Controller('api/v1')
export class CommerceController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Get('products')
  listProducts(@Query() query: Record<string, unknown>) {
    return this.commerce.listProducts(query);
  }

  @Get('products/:id')
  getProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.getProduct(id);
  }

  @Get('categories')
  listCategories() {
    return this.commerce.listCategories();
  }

  @Get('inventory/:productId')
  getStock(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.commerce.getStock(productId);
  }

  @Post('orders')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody(placeOrderBody)
  async placeOrder(@Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.placeOrder(key, body, auth);
  }

  @Get('orders')
  async listOrders(@Headers('authorization') auth?: string) {
    return this.commerce.listOrders(auth);
  }

  @Get('orders/:id')
  async getOrder(@Param('id', ParseUUIDPipe) id: string, @Headers('authorization') auth?: string) {
    return this.commerce.getOrder(id, auth);
  }

  @Post('orders/:id/payment')
  @HttpCode(200)
  @ApiBody(mockPaymentBody)
  async mockPayment(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.mockPayment(id, body, auth);
  }

  @Post('auth/register')
  register(@Body() body: unknown) {
    return this.commerce.register(body);
  }

  @Post('auth/login')
  @HttpCode(200)
  login(@Body() body: unknown) {
    return this.commerce.login(body);
  }

  @Get('auth/session')
  session(@Headers('authorization') auth?: string) {
    return this.commerce.session(auth);
  }

  @Post('auth/logout')
  logout(@Headers('authorization') auth?: string) {
    return this.commerce.logout(auth);
  }

  @Get('notifications')
  async inbox(@Headers('authorization') auth?: string) {
    return this.commerce.inbox(auth);
  }

  @Post('webhooks/mock-payment')
  @HttpCode(202)
  paymentWebhook(@Req() req: RawBodyRequest<IncomingMessage>, @Headers('x-payment-signature') signature?: string) {
    return this.commerce.paymentWebhook(req.rawBody, signature);
  }

  @Get('admin/products')
  async adminProducts(@Headers('authorization') auth?: string) {
    return this.commerce.adminProducts(auth);
  }

  @Post('admin/products')
  async addProduct(@Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.addProduct(body, auth);
  }

  @Put('admin/products/:id')
  async updateProduct(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.updateProduct(id, body, auth);
  }

  @Put('admin/inventory/:id')
  async setStock(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.setStock(id, body, auth);
  }

  @Get('admin/orders')
  async adminOrders(@Headers('authorization') auth?: string) {
    return this.commerce.adminOrders(auth);
  }

  @Get('admin/orders/:id/refunds')
  async refunds(@Param('id', ParseUUIDPipe) id: string, @Headers('authorization') auth?: string) {
    return this.commerce.refunds(id, auth);
  }

  @Post('admin/orders/:id/refunds')
  async refund(@Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Headers('authorization') auth?: string) {
    return this.commerce.refund(id, key, body, auth);
  }
}
