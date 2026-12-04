import 'reflect-metadata';
import { installHttp } from '@ecom/runtime';
import { Controller, Get, Inject, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { AttemptsController } from './attempts.controller';
import { AttemptsService } from './attempts.service';
import { PaymentEventsController } from './payment-events.controller';
import { PaymentEventsService } from './payment-events.service';
import { PaymentEventsWorker } from './payment-events.worker';

const service = 'payment-service';
const databaseUrl = process.env.PAYMENT_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('Set DATABASE_URL or PAYMENT_DATABASE_URL');
const parsedUrl = URL.parse(databaseUrl);
if (!parsedUrl || !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
  throw new Error('The configured database URL must be a valid PostgreSQL URL');
}
const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on('error', () => console.error(JSON.stringify({ service: 'payment-service', event: 'database_idle_connection_lost' })));

@Controller('health')
class HealthController {
  constructor(@Inject(PaymentEventsService) private readonly payments: PaymentEventsService) {}

  @Get()
  health() { return { status: 'ok', service }; }

  @Get('ready')
  async ready() {
    await this.payments.checkReadiness();
    return this.health();
  }
}
@Module({
  controllers: [HealthController, AttemptsController, PaymentEventsController],
  providers: [AttemptsService, PaymentEventsService, PaymentEventsWorker, { provide: Pool, useValue: pool }],
})
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'], rawBody: true });
  installHttp(app, 'payment-service');
  app.enableShutdownHooks();
  const config = new DocumentBuilder().setTitle(service).setVersion('1.0').build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3005), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
