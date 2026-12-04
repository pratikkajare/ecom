import type { IncomingMessage, ServerResponse } from 'node:http';

export function installHttp(app: { use(fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): unknown }, service: string): void;
export function requestHeaders(): Record<string, string>;
export function post(url: string, body: unknown): Promise<void>;
export function publishOutbox(
  pool: { query: (...args: any[]) => Promise<any> }, schema: 'orders' | 'payments',
  deliver: (event: any) => Promise<void>,
): Promise<void>;
export function send(queue: string, event: unknown): Promise<void>;
export function consume(queue: string, handler: (event: unknown) => Promise<unknown>): Promise<void>;
