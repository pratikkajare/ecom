import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { consume, post, publishOutbox, send } from '@ecom/runtime';
import { Pool } from 'pg';
import { OrdersService } from './orders.service';

@Injectable()
export class OrderEventsWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private publishing = false;
  private consuming = false;
  constructor(
    @Inject(Pool) private readonly database: Pool,
    @Inject(OrdersService) private readonly orders: OrdersService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.publish();
      if (process.env.PAYMENT_EVENTS_QUEUE_URL) void this.consume(process.env.PAYMENT_EVENTS_QUEUE_URL);
    }, 3000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  private async publish() {
    if (this.publishing) return;
    this.publishing = true;
    try {
      await publishOutbox(this.database, 'orders', (event) => {
        const queue = process.env.NOTIFICATION_QUEUE_URL;
        const origin = process.env.NOTIFICATION_SERVICE_URL || 'http://127.0.0.1:3007';
        return queue ? send(queue, event) : post(new URL('/internal/notifications', origin).href, event);
      });
    } catch {
      console.error(JSON.stringify({ service: 'order-service', event: 'outbox_unavailable' }));
    } finally {
      this.publishing = false;
    }
  }

  private async consume(queue: string) {
    if (this.consuming) return;
    this.consuming = true;
    try { await consume(queue, (event) => this.orders.receivePaymentOutcome(event)); }
    catch { console.error(JSON.stringify({ service: 'order-service', event: 'queue_unavailable' })); }
    finally { this.consuming = false; }
  }
}
