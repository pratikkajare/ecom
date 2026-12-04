const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');

const context = new AsyncLocalStorage();
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

function requestHeaders() {
  return context.getStore() ?? {};
}

function installHttp(app, service) {
  const counts = new Map();
  const ipWindows = new Map();
  app.use((req, res, next) => {
    const path = req.url.split('?')[0];
    if (path === '/metrics') {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      const lines = ['# TYPE ecom_http_requests_total counter', '# TYPE ecom_http_request_duration_seconds summary'];
      for (const [status, { count, seconds }] of counts) {
        const labels = `{service="${service}",status="${status}"}`;
        lines.push(`ecom_http_requests_total${labels} ${count}`);
        lines.push(`ecom_http_request_duration_seconds_count${labels} ${count}`);
        lines.push(`ecom_http_request_duration_seconds_sum${labels} ${seconds}`);
      }
      res.end(lines.join('\n') + '\n');
      return;
    }

    const suppliedId = req.headers['x-request-id'];
    const id = typeof suppliedId === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(suppliedId) ? suppliedId : randomUUID();
    const incomingTrace = req.headers.traceparent;
    const traceId = typeof incomingTrace === 'string' && /^00-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}$/.test(incomingTrace)
      ? incomingTrace.split('-')[1] : randomBytes(16).toString('hex');
    const traceparent = `00-${traceId}-${randomBytes(8).toString('hex')}-01`;
    res.setHeader('X-Request-Id', id);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      const totals = counts.get(res.statusCode) ?? { count: 0, seconds: 0 };
      totals.count += 1;
      totals.seconds += seconds;
      counts.set(res.statusCode, totals);
      if (!path.startsWith('/health')) console.log(JSON.stringify({
        service, requestId: id, traceId, method: req.method, status: res.statusCode, durationMs: Math.round(seconds * 1000),
      }));
    });

    if (service === 'api-gateway' && req.method !== 'GET' && /\/api\/v1\/(auth|orders|admin)\b/.test(path)) {
      const key = req.socket.remoteAddress ?? 'local';
      const minute = Math.floor(Date.now() / 60000);
      if (ipWindows.size >= 1000) {
        for (const [ip, window] of ipWindows) if (window.minute !== minute) ipWindows.delete(ip);
      }
      const previous = ipWindows.get(key);
      const count = previous?.minute === minute ? previous.count + 1 : 1;
      if (count > 120 || (ipWindows.size >= 1000 && !ipWindows.has(key))) {
        res.statusCode = 429;
        res.setHeader('Retry-After', '60');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ statusCode: 429, message: 'Too many requests. Try again in a minute.' }));
        return;
      }
      ipWindows.set(key, { minute, count });
    }
    context.run({ 'X-Request-Id': id, traceparent }, next);
  });
}

async function post(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...requestHeaders() },
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error('Event consumer returned HTTP ' + response.status);
}

async function publishOutbox(pool, schema, deliver) {
  if (!['orders', 'payments'].includes(schema)) throw new Error('Invalid outbox schema');
  const { rows } = await pool.query(`
    UPDATE ${schema}.outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '45 seconds'
    WHERE id IN (
      SELECT id FROM ${schema}.outbox
      WHERE published_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
      ORDER BY next_attempt_at, id LIMIT 5 FOR UPDATE SKIP LOCKED
    )
    RETURNING id, payload, attempts
  `);
  await Promise.all(rows.map(async ({ id, payload, attempts }) => {
    try {
      await deliver(payload);
      await pool.query(`UPDATE ${schema}.outbox SET published_at = now(), failed_at = NULL WHERE id = $1`, [id]);
    } catch {
      const retry = Math.min(300, 2 ** Math.min(attempts, 9));
      await pool.query(`
        UPDATE ${schema}.outbox SET next_attempt_at = now() + $2 * interval '1 second',
          failed_at = CASE WHEN attempts >= 20 THEN now() ELSE NULL END
        WHERE id = $1 AND published_at IS NULL
      `, [id, retry]);
      console.error(JSON.stringify({ schema, eventId: id, attempts, event: attempts >= 20 ? 'outbox_failed' : 'outbox_retry' }));
    }
  }));
}

let cachedCredentials;
async function credentials() {
  if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    return {
      AccessKeyId: process.env.AWS_ACCESS_KEY_ID,
      SecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      Token: process.env.AWS_SESSION_TOKEN,
    };
  }
  if (cachedCredentials && Date.parse(cachedCredentials.Expiration) > Date.now() + 60000) return cachedCredentials;
  const relative = process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  if (!relative || !/^\/v2\/credentials\/[a-fA-F0-9-]+$/.test(relative)) throw new Error('SQS requires ECS task credentials or AWS environment credentials');
  const response = await fetch('http://169.254.170.2' + relative, { signal: AbortSignal.timeout(3000), redirect: 'error' });
  if (!response.ok) throw new Error('ECS task credentials unavailable');
  cachedCredentials = await response.json();
  return cachedCredentials;
}

async function sqs(queue, action, parameters) {
  const url = new URL(queue);
  const region = url.hostname.match(/^sqs\.([a-z0-9-]+)\.amazonaws\.com$/)?.[1];
  if (!region || url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Invalid regional SQS URL');
  const info = await credentials();
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const body = JSON.stringify({ QueueUrl: queue, ...parameters });
  const headers = {
    'content-type': 'application/x-amz-json-1.0',
    host: url.hostname,
    'x-amz-date': date,
    'x-amz-target': 'AmazonSQS.' + action,
  };
  if (info.Token) headers['x-amz-security-token'] = info.Token;
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((key) => key + ':' + headers[key] + '\n').join('');
  const signed = names.join(';');
  const canonical = ['POST', '/', '', canonicalHeaders, signed, sha256(body)].join('\n');
  const scope = day + '/' + region + '/sqs/aws4_request';
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + info.SecretAccessKey, day), region), 'sqs'), 'aws4_request');
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n')).toString('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${info.AccessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
  const response = await fetch(url.origin + '/', { method: 'POST', headers, body, signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('SQS ' + action + ' returned HTTP ' + response.status);
  }
  return response.json();
}

async function send(queue, event) {
  await sqs(queue, 'SendMessage', { MessageBody: JSON.stringify(event) });
}

async function consume(queue, handler) {
  const result = await sqs(queue, 'ReceiveMessage', { WaitTimeSeconds: 5, MaxNumberOfMessages: 5, VisibilityTimeout: 60 });
  await Promise.all((result.Messages ?? []).map(async (message) => {
    try {
      await handler(JSON.parse(message.Body));
      await sqs(queue, 'DeleteMessage', { ReceiptHandle: message.ReceiptHandle });
    } catch {
      console.error(JSON.stringify({ event: 'queue_message_retry', messageId: message.MessageId }));
    }
  }));
}

module.exports = { installHttp, requestHeaders, post, publishOutbox, send, consume };
