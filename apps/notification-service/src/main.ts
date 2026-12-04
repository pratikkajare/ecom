import 'reflect-metadata';
import {
  Body, Controller, Get, Headers, Inject, Injectable, Module, OnApplicationBootstrap,
  OnApplicationShutdown, Post,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { consume, installHttp } from '@ecom/runtime';
import { Pool } from 'pg';
import { Inbox } from './inbox.service';

const connectionString = process.env.NOTIFICATION_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) throw new Error('Set NOTIFICATION_DATABASE_URL or DATABASE_URL');
const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on('error', () => console.error(JSON.stringify({ service: 'notification-service', event: 'database_idle_connection_lost' })));
@Controller('internal/notifications')
class NotificationsController {
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {}

  @Post()
  receive(@Body() body: unknown) { return this.inbox.receive(body); }

  @Get()
  list(@Headers('x-customer-id') customer?: string) { return this.inbox.list(customer); }
}

@Injectable()
class NotificationWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {}

  onApplicationBootstrap() {
    const queue = process.env.NOTIFICATION_QUEUE_URL;
    if (!queue) return;
    this.timer = setInterval(() => void this.tick(queue), 3000);
    this.timer.unref();
  }

  onApplicationShutdown() { clearInterval(this.timer); }

  private async tick(queue: string) {
    if (this.busy) return;
    this.busy = true;
    try { await consume(queue, (event) => this.inbox.receive(event)); }
    catch { console.error(JSON.stringify({ service: 'notification-service', event: 'queue_unavailable' })); }
    finally { this.busy = false; }
  }
}

@Controller('health')
class HealthController {
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {}

  @Get()
  health() { return { status: 'ok', service: 'notification-service' }; }

  @Get('ready')
  async ready() {
    await this.inbox.checkReadiness();
    return this.health();
  }
}

@Module({
  controllers: [HealthController, NotificationsController],
  providers: [Inbox, NotificationWorker, { provide: Pool, useValue: pool }],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  installHttp(app, 'notification-service');
  app.enableShutdownHooks();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('notification-service').build()));
  await app.listen(Number(process.env.PORT ?? 3007), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
