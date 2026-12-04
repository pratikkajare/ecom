import { BadGatewayException, BadRequestException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { requestHeaders } from '@ecom/runtime';
import type { AdminOrderSnapshot, SessionIdentity } from './interfaces/commerce.interface';

const catalog = process.env.CATALOG_SERVICE_URL || 'http://127.0.0.1:3002';
const inventory = process.env.INVENTORY_SERVICE_URL || 'http://127.0.0.1:3003';
const orders = process.env.ORDER_SERVICE_URL || 'http://127.0.0.1:3004';
const payment = process.env.PAYMENT_SERVICE_URL || 'http://127.0.0.1:3005';
const identity = process.env.IDENTITY_SERVICE_URL || 'http://127.0.0.1:3006';
const notifications = process.env.NOTIFICATION_SERVICE_URL || 'http://127.0.0.1:3007';

async function forward(origin: string, path: string, query?: URLSearchParams, options?: RequestInit) {
  let response: Response;
  let body: unknown;
  try {
    const url = new URL(path, origin);
    if (query) url.search = query.toString();
    response = await fetch(url, {
      ...options,
      headers: { ...requestHeaders(), ...options?.headers },
      signal: AbortSignal.timeout(options?.method === 'POST' ? 35000 : 6000),
      redirect: 'error',
    });
    body = await response.json();
  } catch {
    throw new BadGatewayException('Commerce service unavailable');
  }
  if (response.status >= 500 && response.status !== 503) throw new BadGatewayException('Commerce service unavailable');
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null ? body : 'Commerce request failed';
    throw new HttpException(message, response.status);
  }
  return body;
}

function json(body: unknown, headers: Record<string, string> = {}, method = 'POST'): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

async function customer(authorization?: string, admin = false): Promise<string> {
  if (!authorization) {
    if (!admin && process.env.DEMO_CHECKOUT === '1') return 'demo';
    throw new UnauthorizedException('Sign in to continue');
  }
  const user = await forward(identity, '/api/v1/auth/session', undefined, {
    headers: { Authorization: authorization },
  }) as SessionIdentity;
  if (admin && user.role !== 'admin') throw new ForbiddenException('Admin access required');
  return user.id;
}

@Injectable()
export class CommerceService {
  listProducts(query: Record<string, unknown>) {
    const filters = new URLSearchParams();
    for (const key of ['q', 'categoryId', 'limit', 'offset']) {
      const value = query[key];
      if (value === undefined) continue;
      if (typeof value !== 'string') throw new BadRequestException(`${key} must be a single value`);
      filters.set(key, value);
    }
    return forward(catalog, '/api/v1/products', filters);
  }

  getProduct(id: string) {
    return forward(catalog, `/api/v1/products/${id}`);
  }

  listCategories() {
    return forward(catalog, '/api/v1/categories');
  }

  getStock(productId: string) {
    return forward(inventory, `/api/v1/inventory/${productId}`);
  }

  async placeOrder(key: string | undefined, body: unknown, auth?: string) {
    const id = await customer(auth);
    return forward(orders, '/api/v1/orders', undefined, json(body, {
      'X-Customer-Id': id, ...(key === undefined ? {} : { 'Idempotency-Key': key }),
    }));
  }

  async listOrders(auth?: string) {
    return forward(orders, '/api/v1/orders', undefined, { headers: { 'X-Customer-Id': await customer(auth) } });
  }

  async getOrder(id: string, auth?: string) {
    return forward(orders, `/api/v1/orders/${id}`, undefined, { headers: { 'X-Customer-Id': await customer(auth) } });
  }

  async mockPayment(id: string, body: unknown, auth?: string) {
    return forward(orders, `/api/v1/orders/${id}/payment`, undefined, json(body, { 'X-Customer-Id': await customer(auth) }));
  }

  register(body: unknown) {
    return forward(identity, '/api/v1/auth/register', undefined, json(body));
  }

  login(body: unknown) {
    return forward(identity, '/api/v1/auth/login', undefined, json(body));
  }

  session(auth?: string) {
    return forward(identity, '/api/v1/auth/session', undefined, { headers: { Authorization: auth ?? '' } });
  }

  logout(auth?: string) {
    return forward(identity, '/api/v1/auth/logout', undefined, json({}, { Authorization: auth ?? '' }));
  }

  async inbox(auth?: string) {
    const id = await customer(auth);
    if (id === 'demo') return { items: [] };
    return forward(notifications, '/internal/notifications', undefined, { headers: { 'X-Customer-Id': id } });
  }

  paymentWebhook(rawBody?: Buffer, signature?: string) {
    if (!rawBody) throw new BadRequestException('Provide a JSON webhook');
    return forward(payment, '/webhooks/mock-payment', undefined, {
      method: 'POST', body: Uint8Array.from(rawBody),
      headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': signature ?? '' },
    });
  }

  async adminProducts(auth?: string) {
    await customer(auth, true);
    return forward(catalog, '/admin/products');
  }

  async addProduct(body: unknown, auth?: string) {
    await customer(auth, true);
    return forward(catalog, '/admin/products', undefined, json(body));
  }

  async updateProduct(id: string, body: unknown, auth?: string) {
    await customer(auth, true);
    return forward(catalog, `/admin/products/${id}`, undefined, json(body, {}, 'PUT'));
  }

  async setStock(id: string, body: unknown, auth?: string) {
    await customer(auth, true);
    await forward(catalog, `/admin/products/${id}`);
    return forward(inventory, `/admin/inventory/${id}`, undefined, json(body, {}, 'PUT'));
  }

  async adminOrders(auth?: string) {
    await customer(auth, true);
    return forward(orders, '/admin/orders');
  }

  async refunds(id: string, auth?: string) {
    await customer(auth, true);
    return forward(payment, `/admin/orders/${id}/refunds`);
  }

  async refund(id: string, key: string | undefined, body: unknown, auth?: string) {
    await customer(auth, true);
    const order = await forward(orders, `/admin/orders/${id}`) as AdminOrderSnapshot;
    if (order.status !== 'CONFIRMED') {
      throw new BadRequestException('Only confirmed orders can be refunded');
    }
    return forward(payment, `/admin/orders/${id}/refunds`, undefined, json(body, {
      ...(key ? { 'Idempotency-Key': key } : {}), ...(order.customerId === 'demo' ? {} : { 'X-Customer-Id': order.customerId }),
    }));
  }
}
