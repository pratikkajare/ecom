# Form & Field

A Next.js storefront and seven NestJS services for a complete mock purchase. Catalog, inventory, orders, payments, identity, and notifications own separate Neon PostgreSQL schemas. The API gateway authenticates customers and routes their requests.

## Run locally

Use Node.js 22 LTS, pnpm 10.17.1, and your Neon database.

1. Run `pnpm install --frozen-lockfile`.
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL`. Keep the quotes around the connection string.
3. Run `pnpm migrate && pnpm seed`. Migrations are repeatable. Seeding preserves existing stock.
4. Run `pnpm dev` and visit [the storefront](http://localhost:3000). Stop any earlier development processes first if those ports are already occupied.
5. Create an account. Add a product to your bag, reserve stock at checkout, then choose a mock payment outcome. The Orders page shows status and notifications.

To enable administration, register an account, then run the command below with its email. The gateway checks the updated role on every request. Sign out and back in to refresh the storefront navigation.

```bash
ADMIN_EMAIL=you@example.com pnpm --filter identity-service admin:promote
```

Use the Admin screen to create, edit, or archive products, set available stock, inspect orders, and issue partial or full mock refunds.

| Service | Local port |
| --- | ---: |
| Storefront | 3000 |
| Gateway | 3001 |
| Catalog | 3002 |
| Inventory | 3003 |
| Order | 3004 |
| Payment | 3005 |
| Identity | 3006 |
| Notification | 3007 |

Backends listen on loopback by default. Each exposes `/health` and `/docs`. Database services also expose `/health/ready`. Each can override the shared Neon URL with `{SERVICE}_DATABASE_URL`, such as `ORDER_DATABASE_URL`.

### API checkout

Explore the [gateway API](http://localhost:3001/docs). For direct requests, use the bearer token returned by `POST /api/v1/auth/login`. To use the shared demo account with local API calls, set `DEMO_CHECKOUT=1` and restart the gateway.

- `GET /api/v1/products` supports search, category filtering, and pagination.
- `GET /api/v1/inventory/:id` shows available and reserved quantities.
- `POST /api/v1/orders` requires an `Idempotency-Key` header and an `items` array of product IDs and quantities.
- `GET /api/v1/orders` lists your recent orders. `GET /api/v1/orders/:id` shows one order.
- `POST /api/v1/orders/:id/payment` takes `{"outcome":"SUCCESS"}` or `{"outcome":"FAILURE"}`.

The payment window defaults to 15 minutes and begins when the order is saved. Set `ORDER_PAYMENT_WINDOW_SECONDS` to change it for new orders. Retries reuse the same deadline and price snapshot. Success commits stock, and failure or expiry releases it.

Set a random `PAYMENT_WEBHOOK_SECRET` of at least 32 characters to try the signed mock webhook. The script can take an existing event ID to demonstrate idempotency. Use `PAYMENT_WEBHOOK_URL` for an alternate deployment.

```bash
node --env-file=.env scripts/mock-payment-webhook.mjs ORDER_ID SUCCESS
```

### Compose and monitoring

```bash
docker compose run --rm --build migrate
docker compose run --rm migrate pnpm seed
docker compose --profile monitoring up --build
```

The application containers connect to Neon. The monitoring profile serves Prometheus on port 9090 and the preloaded Grafana dashboard on port 3030, both on localhost.

### Verify and deploy

Run `pnpm lint` and `pnpm build`. Run the isolated PostgreSQL checkout suite with the same setup used by CI.

```bash
test_dir="$(mktemp -d)"
npm install --prefix "$test_dir" --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.15
ECOM_TEST_PGLITE_PATH="$test_dir/node_modules/@electric-sql/pglite" pnpm test
```

Add `ECOM_CHECKOUT_BENCHMARK=1` to run the isolated load comparison. For live testing and AWS deployment, see [the operations runbook](docs/operations.md).
