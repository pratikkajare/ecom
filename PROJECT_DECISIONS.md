# Project decisions

This file records decisions that future Codex sessions and contributors should use as project context. Update it when a decision changes; keep credentials and other secrets out of this file.

## Architecture

- Keep a microservice architecture, with independently runnable services and clear ownership of business logic and data.
- Phase 1 establishes the monorepo, Next.js app, API gateway, and NestJS catalog, inventory, order, and payment service structure. Additional services can follow as their features are implemented.
- Build the first complete purchase flow before expanding into optional infrastructure and additional services.
- NestJS controllers handle HTTP routes and delegate to injectable services. Services own business logic and database access, including readiness queries.
- Each service keeps request and event DTOs, their validation, and OpenAPI request schemas in `src/dto/*.dto.ts`. Domain models, database rows, and upstream response interfaces live in `src/interfaces/*.interface.ts`.

## PostgreSQL and local development

- Use the Neon PostgreSQL database supplied by the user. Do not run PostgreSQL in Docker.
- Use a single `DATABASE_URL` for local development. Each service owns its tables and migrations. Use service-specific URLs when assigning services separate databases or schemas and credentials.
- Catalog uses Drizzle ORM through its existing `pg` pool. Its table definitions live in `apps/catalog-service/src/db/schema.ts`. The SQL migration runner owns schema changes, and inventory, orders, and payments use their existing SQL queries and transactions.
- Store connection strings in local environment variables, never in source control or this document. Provide a secret-free environment example.
- Docker Compose may run application services and other local dependencies, but must not provision PostgreSQL.

## Initial scope

- Use seeded products, a demo customer, a browser-side cart, and mock payments for the first end-to-end purchase flow.
- Add identity, persistent carts, notifications, and a fuller admin experience in later phases.
- Phase 2 covers catalog and inventory. They own the `catalog` and `inventory` schemas and share product UUIDs through their APIs without cross-schema foreign keys.
- Track stock at a single location per product to start. Inventory reserves stock atomically, keeps one reservation per order, and supports idempotent commit and release. The gateway exposes read endpoints. Reservation writes use the internal inventory API.
- Phase 3 adds checkout for the shared demo customer. Orders persist the catalog price snapshot and the payment decision. The mock payment service records one immutable attempt per order. A recovery job retries interrupted steps and releases unpaid reservations when their payment window ends.
- Checkout records its deadline before the first stock reservation call. Retries and recovery use the same deadline.
- Identity owns users and hashed session tokens. The gateway scopes orders to the authenticated user and checks administrator roles. Local demo API access is an explicit setting.
- The storefront keeps the cart in the browser. Payment simulation and signed mock webhooks use the same order state machine. Refunds are bounded by the captured amount and notifications are stored in a customer inbox.
- Local outbox publishers deliver to private HTTP services. ECS uses SQS and dead-letter queues. Deployments use Neon and independently deployed ECS services.
