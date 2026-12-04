import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const origin = new URL(process.env.ECOM_LOAD_URL || 'http://127.0.0.1:3001');
const samples = Number(process.env.ECOM_LOAD_REQUESTS ?? 100);
const concurrency = Number(process.env.ECOM_LOAD_CONCURRENCY ?? 5);
const product = process.env.ECOM_LOAD_ORDER_PRODUCT;
const token = process.env.ECOM_LOAD_TOKEN;
if (!Number.isInteger(samples) || !Number.isInteger(concurrency) ||
    samples < 1 || samples > 10000 || concurrency < 1 || concurrency > 100) {
  throw new Error('Use 1–10000 requests and 1–100 concurrent clients');
}
if (product && (!token || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(product))) {
  throw new Error('Order load requires a product UUID and a session token for a test deployment');
}

async function request(path, data, key) {
  const response = await fetch(new URL(path, origin), {
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    redirect: 'error', signal: AbortSignal.timeout(40000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status };
  }
  return { status: response.status, data: await response.json() };
}

let started = 0;
const successful = [];
const statuses = new Map();
const began = performance.now();
await Promise.all(Array.from({ length: Math.min(concurrency, samples) }, async () => {
  while (started < samples) {
    started += 1;
    const start = performance.now();
    let status;
    try {
      let outcome = product
        ? await request('/api/v1/orders', { items: [{ productId: product, quantity: 1 }] }, randomUUID())
        : await request('/api/v1/products?limit=12');
      if (product && outcome.data?.id) {
        outcome = await request('/api/v1/orders/' + outcome.data.id + '/payment', { outcome: 'FAILURE' });
      }
      status = outcome.status;
    } catch { status = 'network_error'; }
    statuses.set(status, (statuses.get(status) || 0) + 1);
    if (typeof status === 'number' && status >= 200 && status < 300) successful.push(performance.now() - start);
  }
}));
successful.sort((a, b) => a - b);
const percentile = (p) => successful.length ? Math.round(successful[Math.ceil(successful.length * p) - 1]) : null;
const seconds = (performance.now() - began) / 1000;
console.log(JSON.stringify({
  scenario: product ? 'order with mock decline' : 'catalog reads',
  samples, concurrency, seconds: Math.round(seconds * 100) / 100, throughput: Math.round(samples / seconds * 100) / 100,
  successful: successful.length, statuses: Object.fromEntries(statuses), p50Ms: percentile(.5), p95Ms: percentile(.95),
}, null, 2));
if (successful.length < samples) process.exitCode = 1;
