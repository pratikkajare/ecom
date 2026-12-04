import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
const sessionCookie = 'ecom_session';
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const routes: Record<string, RegExp> = {
  GET: new RegExp(`^(?:products(?:/${uuid})?|categories|inventory/${uuid}|auth/session|orders(?:/${uuid})?|notifications|admin/(?:products|orders(?:/${uuid}/refunds)?))$`, 'i'),
  POST: new RegExp(`^(?:auth/(?:register|login|logout)|orders(?:/${uuid}/payment)?|admin/(?:products|orders/${uuid}/refunds)|webhooks/mock-payment)$`, 'i'),
  PUT: new RegExp(`^admin/(?:inventory|products)/${uuid}$`, 'i'),
};

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  if (!routes[request.method]?.test(path)) return NextResponse.json({ message: 'Endpoint not found' }, { status: 404 });
  const headers = new Headers();
  const token = request.cookies.get(sessionCookie)?.value;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  for (const name of ['content-type', 'idempotency-key', 'x-payment-signature', 'x-request-id', 'traceparent']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  let body: ArrayBuffer | undefined;
  if (request.method !== 'GET') {
    if (request.headers.get('sec-fetch-site') === 'cross-site') {
      return NextResponse.json({ message: 'Cross-site changes are prohibited' }, { status: 403 });
    }
    if (path !== 'auth/logout' && !headers.get('content-type')?.startsWith('application/json')) {
      return NextResponse.json({ message: 'Use a JSON request body' }, { status: 415 });
    }
    if (Number(request.headers.get('content-length')) > 65536) {
      return NextResponse.json({ message: 'Request is too large' }, { status: 413 });
    }
    body = await request.arrayBuffer();
    if (body.byteLength > 65536) return NextResponse.json({ message: 'Request is too large' }, { status: 413 });
  }
  try {
    const url = new URL(`/api/v1/${path}`, process.env.GATEWAY_URL || 'http://127.0.0.1:3001');
    url.search = request.nextUrl.search;
    const response = await fetch(url, {
      method: request.method, headers, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(40000),
    });
    const payload = await response.json();
    const startsSession = response.ok && (path === 'auth/login' || path === 'auth/register');
    const result = NextResponse.json(startsSession ? payload.user : payload, {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
    const id = response.headers.get('x-request-id');
    if (id) result.headers.set('X-Request-Id', id);
    if (startsSession) {
      result.cookies.set(sessionCookie, payload.token, {
        httpOnly: true, sameSite: 'strict', secure: process.env.SECURE_COOKIES === '1', maxAge: 28800, path: '/',
      });
    }
    if (path === 'auth/logout' && (response.ok || response.status === 401)) result.cookies.delete(sessionCookie);
    return result;
  } catch {
    return NextResponse.json({ message: 'The shop service is unavailable. Please retry.' }, { status: 503 });
  }
}

export { proxy as GET, proxy as POST, proxy as PUT };
