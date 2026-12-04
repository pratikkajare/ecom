import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { post, publishOutbox, send } from '@ecom/runtime';
import { Pool } from 'pg';

@Injectable()
export class PaymentEventsWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(@Inject(Pool) private readonly database: Pool) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), 3000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await publishOutbox(this.database, 'payments', async (event) => {
        const payment = event.type === 'payment.outcome';
        const queue = payment ? process.env.PAYMENT_EVENTS_QUEUE_URL : process.env.NOTIFICATION_QUEUE_URL;
        const url = payment
          ? new URL('/internal/payment-events', process.env.ORDER_SERVICE_URL || 'http://127.0.0.1:3004')
          : new URL('/internal/notifications', process.env.NOTIFICATION_SERVICE_URL || 'http://127.0.0.1:3007');
        if (queue) await send(queue, event);
        else await post(url.href, event);
      });
    } catch {
      console.error(JSON.stringify({ service: 'payment-service', event: 'outbox_unavailable' }));
    } finally {
      this.busy = false;
    }
  }
}
