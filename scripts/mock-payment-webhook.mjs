import { createHmac, randomUUID } from 'node:crypto';

const [orderId, outcome, eventId = randomUUID()] = process.argv.slice(2);
const secret = process.env.PAYMENT_WEBHOOK_SECRET;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
if (!secret || secret.length < 32 || !uuid.test(orderId ?? '') || !uuid.test(eventId) ||
    !['SUCCESS', 'FAILURE'].includes(outcome)) {
  throw new Error('Set PAYMENT_WEBHOOK_SECRET and provide ORDER_ID SUCCESS|FAILURE [EVENT_ID]');
}

const body = JSON.stringify({ orderId, outcome, eventId });
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac('sha256', secret).update(timestamp + '.').update(body).digest('hex');
const webhook = process.env.PAYMENT_WEBHOOK_URL || 'http://127.0.0.1:3001/api/v1/webhooks/mock-payment';
const response = await fetch(webhook, {
  method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(40000),
  headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': `t=${timestamp},v1=${signature}` },
});
console.log(JSON.stringify({ eventId, status: response.status, response: await response.json() }));
if (!response.ok) process.exitCode = 1;
