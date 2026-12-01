# Project decisions

This file records decisions that future Codex sessions and contributors should use as project context. Update it when a decision changes; keep credentials and other secrets out of this file.

## Architecture

- Keep a microservice architecture, with independently runnable services and clear ownership of business logic and data.
- Phase 1 establishes the monorepo, Next.js app, API gateway, and NestJS catalog, inventory, order, and payment service structure. Additional services can follow as their features are implemented.
- Build the first complete purchase flow before expanding into optional infrastructure and additional services.

## PostgreSQL and local development

- Use the Neon PostgreSQL database supplied by the user. Do not run PostgreSQL in Docker.
- Use a single `DATABASE_URL` for local development. Each service owns its tables and migrations. Use service-specific URLs when assigning services separate databases or schemas and credentials.
- Store connection strings in local environment variables, never in source control or this document. Provide a secret-free environment example.
- Docker Compose may run application services and other local dependencies, but must not provision PostgreSQL.

## Initial scope

- Use seeded products, a demo customer, a browser-side cart, and mock payments for the first end-to-end purchase flow.
- Add identity, persistent carts, notifications, and a fuller admin experience in later phases.
- Phase 2 covers catalog and inventory. They own the `catalog` and `inventory` schemas and share product UUIDs through their APIs without cross-schema foreign keys.
- Track stock at a single location per product to start. Inventory reserves stock atomically, keeps one reservation per order, and supports idempotent commit and release. The gateway exposes read endpoints. Reservation writes use the internal inventory API.
- Phase 3 adds checkout for the shared demo customer. Orders persist the catalog price snapshot and the payment decision. The mock payment service records one immutable attempt per order. A recovery job retries interrupted steps and releases unpaid reservations when their payment window ends.
