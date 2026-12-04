export class ShopError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/shop/' + path, { cache: 'no-store', ...options });
  const body = await response.json();
  if (!response.ok) {
    throw new ShopError(response.status, typeof body.message === 'string' ? body.message : 'Something went wrong. Please retry.');
  }
  return body as T;
}

export function json(body: unknown, method = 'POST', key?: string): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  };
}

export function minorUnits(price: string) {
  const [whole, fraction = ''] = price.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function formatMinor(amount: bigint | string, currency: string) {
  const value = BigInt(amount);
  const format = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const cents = (value % 100n).toString().padStart(2, '0');
  return format.formatToParts(value / 100n).map((part) => part.type === 'fraction' ? cents : part.value).join('');
}

export function money(price: string, currency: string) {
  return formatMinor(minorUnits(price), currency);
}

export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please retry.';
export const orderStatus = (status: string) => ({
  RESERVING: 'Reserving stock', OUT_OF_STOCK: 'Out of stock', PENDING_PAYMENT: 'Awaiting payment',
  PROCESSING_PAYMENT: 'Processing payment', CONFIRMED: 'Confirmed', PAYMENT_FAILED: 'Payment failed', EXPIRED: 'Expired',
}[status] ?? status);
