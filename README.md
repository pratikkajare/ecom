# E-commerce platform

The platform runs a Next.js app, an API gateway, and separate NestJS catalog, inventory, order, and payment services. Each service owns its PostgreSQL schema.

## Prerequisites

Node.js 22 LTS, pnpm 10.17.1, and a Neon PostgreSQL database. All four services can share one Neon connection string for local development.

## Local development

1. Run `pnpm install`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your Neon connection string. Keep the quotes around the URL and keep `.env` local.
3. Run `pnpm migrate` to apply the service schemas and `pnpm seed` to add sample products and stock. Rerunning the seed preserves existing stock quantities.
4. Run `pnpm dev`. The database-backed services read the workspace `.env` automatically. The web app uses port 3000, the gateway uses 3001, and catalog, inventory, order, and payment use 3002–3005 respectively.

Each NestJS application exposes `/health` and Swagger at `/docs`. Database-backed services also expose `/health/ready`, which checks their service schema in Neon.

To start only the catalog service, run `pnpm --filter catalog-service dev`. From another terminal, check `http://127.0.0.1:3002/health` to confirm it is running, then check `http://127.0.0.1:3002/health/ready` for the database connection. A connection refusal means the service is unreachable. HTTP 503 from the readiness endpoint means the database check failed.

To give a service its own database or credentials, set its override: `CATALOG_DATABASE_URL`, `INVENTORY_DATABASE_URL`, `ORDER_DATABASE_URL`, or `PAYMENT_DATABASE_URL`. Each override takes precedence over `DATABASE_URL` for that service.

## Catalog and inventory

The gateway at `http://localhost:3001` exposes these read endpoints:

| Endpoint | Behavior |
| --- | --- |
| `GET /api/v1/products` | Lists active products. Accepts `q` (name or SKU), `categoryId`, `limit`, and `offset`. |
| `GET /api/v1/products/:id` | Returns one active product. Prices are decimal strings with a currency code. |
| `GET /api/v1/categories` | Lists categories. |
| `GET /api/v1/inventory/:productId` | Returns available and reserved stock. |

The inventory service listens on loopback by default. Its internal `POST /reservations` takes a UUID `orderId` and an array of `{ "productId": "<uuid>", "quantity": 1 }` items. Repeating the same order and items returns the existing reservation. Requests for unavailable stock or different items on an already reserved order return HTTP 409. Use `POST /reservations/:id/commit` to consume reserved stock or `POST /reservations/:id/release` to return it to available stock. Retrying the same transition is safe. These routes are accessible directly on the inventory service at `http://127.0.0.1:3003`.

To run the inventory integration tests, set `TEST_DATABASE_URL` to a separate PostgreSQL test database or Neon branch and run:

```bash
INVENTORY_DATABASE_URL="$TEST_DATABASE_URL" pnpm --filter inventory-service migrate
pnpm --filter inventory-service test:integration
```

## Checkout with mock payments

All checkout routes use a shared demo customer. Use the gateway at `http://localhost:3001` for local development.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/v1/orders` | Accepts an `Idempotency-Key` header and an `items` array. Saves catalog prices and reserves inventory. |
| `GET /api/v1/orders` | Lists the demo customer's 50 most recent orders. |
| `GET /api/v1/orders/:id` | Returns the order's current state. |
| `POST /api/v1/orders/:id/payment` | Accepts `{"outcome":"SUCCESS"}` or `{"outcome":"FAILURE"}`. Success confirms the order and consumes reserved stock. Failure releases it. |

Try a checkout after applying migrations and starting the services.

```bash
curl --fail --silent --show-error http://localhost:3001/api/v1/orders \
  -H "Idempotency-Key: $(uuidgen)" \
  --json '{"items":[{"productId":"20000000-0000-4000-8000-000000000001","quantity":1}]}'

# Replace ORDER_ID with the id returned above.
curl --fail --silent --show-error http://localhost:3001/api/v1/orders/ORDER_ID/payment \
  --json '{"outcome":"SUCCESS"}'
```

Reuse the original key and items to retry order creation, or reuse the same outcome to retry payment. Changing the items or a decided payment outcome returns HTTP 409. A background job resumes interrupted orders every five seconds. It also releases unpaid reservations after the payment window, which defaults to 15 minutes and can be set with `ORDER_PAYMENT_WINDOW_SECONDS`.

Run `pnpm typecheck` and `pnpm build` to check the workspace. Do not place real connection strings in issues, logs, or committed files.
