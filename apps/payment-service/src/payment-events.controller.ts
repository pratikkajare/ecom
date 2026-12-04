import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { PaymentEventsService } from './payment-events.service';
import { parseRefund } from './dto/refund.dto';

@Controller()
export class PaymentEventsController {
  constructor(@Inject(PaymentEventsService) private readonly payments: PaymentEventsService) {}

  @Post('webhooks/mock-payment')
  @HttpCode(202)
  webhook(@Req() req: RawBodyRequest<IncomingMessage>, @Headers('x-payment-signature') signature?: string) {
    return this.payments.webhook(req.rawBody, signature);
  }

  @Get('admin/orders/:id/refunds')
  list(@Param('id', ParseUUIDPipe) orderId: string) {
    return this.payments.listRefunds(orderId);
  }

  @Post('admin/orders/:id/refunds')
  async refund(
    @Param('id', ParseUUIDPipe) orderId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-customer-id') customerId: string | undefined,
    @Body() body: unknown,
  ) {
    return this.payments.refund(orderId, customerId, parseRefund(key, body));
  }
}
