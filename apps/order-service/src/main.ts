import 'reflect-metadata';
import { installHttp } from '@ecom/runtime';
import { Controller, Get, Inject, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { AdminOrdersController, OrdersController, PaymentOutcomesController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderEventsWorker } from './order-events.worker';

const service = 'order-service';
const databaseUrl = process.env.ORDER_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('Set DATABASE_URL or ORDER_DATABASE_URL');
const parsedUrl = URL.parse(databaseUrl);
if (!parsedUrl || !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
  throw new Error('The configured database URL must be a valid PostgreSQL URL');
}
const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on('error', () => console.error(JSON.stringify({ service: 'order-service', event: 'database_idle_connection_lost' })));

@Controller('health')
class HealthController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Get()
  health() { return { status: 'ok', service }; }

  @Get('ready')
  async ready() {
    await this.orders.checkReadiness();
    return this.health();
  }
}
@Module({
  controllers: [HealthController, OrdersController, AdminOrdersController, PaymentOutcomesController],
  providers: [OrdersService, OrderEventsWorker, { provide: Pool, useValue: pool }],
})
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  installHttp(app, 'order-service');
  app.enableShutdownHooks();
  const config = new DocumentBuilder().setTitle(service).setVersion('1.0').build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3004), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
