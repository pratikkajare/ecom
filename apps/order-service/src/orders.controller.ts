import {
  Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiTags } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { mockPaymentBody, parseMockPayment } from './dto/mock-payment.dto';
import { placeOrderBody, parsePlaceOrder } from './dto/place-order.dto';

@ApiTags('Orders')
@Controller('api/v1/orders')
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody(placeOrderBody)
  place(@Headers('idempotency-key') key: unknown, @Body() body: unknown, @Headers('x-customer-id') customer?: string) {
    const order = parsePlaceOrder(key, body);
    return this.orders.place(order.key, order.items, customer);
  }

  @Get()
  list(@Headers('x-customer-id') customer?: string) {
    return this.orders.list(customer);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Headers('x-customer-id') customer?: string) {
    return this.orders.get(id, customer);
  }

  @Post(':id/payment')
  @HttpCode(200)
  @ApiBody(mockPaymentBody)
  pay(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('x-customer-id') customer?: string) {
    const { outcome } = parseMockPayment(body);
    return this.orders.pay(id, outcome, customer);
  }
}

@Controller('admin/orders')
export class AdminOrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Get()
  list() {
    return this.orders.list(null);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.getForAdmin(id);
  }
}

@Controller('internal/payment-events')
export class PaymentOutcomesController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Post()
  receive(@Body() input: unknown) {
    return this.orders.receivePaymentOutcome(input);
  }
}
