# Project decisions

This file records decisions that future Codex sessions and contributors should use as project context. Update it when a decision changes; keep credentials and other secrets out of this file.

## Architecture

- Keep a microservice architecture, with independently runnable services and clear ownership of business logic and data.
- Phase 1 establishes the monorepo, Next.js app, API gateway, and NestJS catalog, inventory, order, and payment service structure. Additional services can follow as their features are implemented.
- Build the first complete purchase flow before expanding into optional infrastructure and additional services.

## PostgreSQL and local development

- Use the Neon PostgreSQL database supplied by the user. Do not run PostgreSQL in Docker.
- Preserve service data ownership with separate databases or schemas and credentials where practical; choose the exact Neon arrangement once its connection details and available permissions are known.
- Store connection strings in local environment variables, never in source control or this document. Provide a secret-free environment example.
- Docker Compose may run application services and other local dependencies, but must not provision PostgreSQL.

## Initial scope

- Use seeded products, a demo customer, a browser-side cart, and mock payments for the first end-to-end purchase flow.
- Add identity, persistent carts, notifications, and a fuller admin experience in later phases.
