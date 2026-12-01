# Scalable E-commerce Order & Payment Processing Platform
## Project Plan

**Architecture:** Microservices  
**Backend:** Node.js, TypeScript, NestJS  
**Frontend:** Next.js  
**Databases:** PostgreSQL + MongoDB  
**Cache:** Redis  
**Cloud:** AWS  
**Messaging:** Amazon SQS + dead-letter queues  
**DevOps:** Docker, GitHub Actions  
**Observability:** CloudWatch, Prometheus, Grafana

## 1. Project objective

Build a production-style e-commerce platform that demonstrates service boundaries, API design, database modelling, transactional consistency, payment safety, asynchronous processing, cloud deployment, CI/CD, monitoring and troubleshooting.

Features:
- Customer registration, login and profile
- Product browsing and administration
- Cart and inventory management
- Order creation and tracking
- Payment initiation, confirmation, failure and refunds
- Notifications
- Admin dashboard for products, inventory, orders and refunds

Use a payment-provider sandbox or mock adapter. Never store raw card details.

## 2. Architecture principles

1. Each microservice owns its business logic and data.
2. A service must not directly access another service's database.
3. Use HTTP for synchronous requests and SQS for background workflows.
4. Make order/payment operations safe to retry.
5. Use PostgreSQL for relational transactional data.
6. Use MongoDB only for document-shaped data with a clear use case.
7. Deliver the core purchase flow before adding advanced infrastructure.
8. Keep services independently deployable.

## 3. High-level architecture

```text
Next.js Customer + Admin UI
            |
       API Gateway/BFF
            |
  +---------+---------+----------+---------+
  |         |         |          |         |
Identity  Catalog    Cart      Order    Payment
Service   Service   Service   Service   Service
  |         |         |          |         |
Postgres Postgres   Redis    Postgres  Postgres
            |                    |
         MongoDB             Inventory
                                  |
                              PostgreSQL

       Amazon SQS + Dead-letter queues
                    |
          Notification Service
             + Background workers

AWS: ECS Fargate, RDS, managed MongoDB hosting,
ElastiCache, SQS, CloudWatch, Secrets Manager
```

### Service ownership

| Service | Responsibility | Primary store |
|---|---|---|
| Identity | Registration, login, tokens, roles | PostgreSQL |
| Catalog | Products, categories, attributes | PostgreSQL + optional MongoDB |
| Cart | Active carts and items | Redis initially |
| Inventory | Stock, reservations, adjustments | PostgreSQL |
| Order | Orders, items, lifecycle | PostgreSQL |
| Payment | Payment attempts, webhooks, refunds | PostgreSQL |
| Notification | Notification jobs and delivery status | PostgreSQL or MongoDB |
| API Gateway/BFF | Client routing, validation, aggregation | No business database |

MongoDB is optional in the first release. A reasonable use is flexible product attributes or notification documents. Keep product pricing, inventory, orders and payments authoritative in PostgreSQL. Do not duplicate ownership of the same fields across databases.

## 4. Main business workflows

### Place an order

1. Customer submits cart and an `Idempotency-Key`.
2. Order service validates product and price information.
3. Inventory service reserves stock.
4. Order service creates a `PENDING_PAYMENT` order and line items.
5. Payment service creates a payment attempt.
6. Provider webhook or verified provider response confirms payment.
7. Payment service updates payment state idempotently.
8. Order service receives payment-success event and confirms the order.
9. Notification service sends confirmation.
10. If payment fails or expires, release the inventory reservation.

Use a Saga for this multi-service workflow. Define compensating actions, such as releasing stock after failed payment.

### Refund

1. Validate payment state and refundable amount.
2. Payment service requests refund from provider.
3. Persist provider response/webhook.
4. Update refund and order state.
5. Notify customer.

Track cumulative refunded amount and prevent it exceeding the captured amount.

### Reliability requirements

- Idempotency keys for order/payment creation
- Unique provider event IDs for webhook deduplication
- Local database transactions
- Transactional outbox for reliable event publishing
- SQS retries and dead-letter queues
- Timeouts and bounded exponential backoff
- Inventory reservation expiry
- Payment reconciliation job
- Correlation IDs across requests, logs and messages

## 5. Database schema

Each service owns its own database/schema and credentials. These are logical starter models.

### Identity — PostgreSQL

**users**
- `id` UUID primary key
- `email` unique, not null
- `password_hash` not null
- `full_name`
- `status` (`ACTIVE`, `LOCKED`, `DISABLED`)
- `created_at`, `updated_at`

**roles:** `id`, `name`  
**user_roles:** `user_id`, `role_id`, composite primary key

### Catalog — PostgreSQL + optional MongoDB

**products**
- `id` UUID primary key
- `sku` unique
- `name`, `description`
- `category_id`
- `price` numeric(12,2)
- `currency` char(3)
- `status` (`DRAFT`, `ACTIVE`, `ARCHIVED`)
- `created_at`, `updated_at`

**categories:** `id`, `name`, `parent_id`

Optional MongoDB product document:
- `productId`
- `attributes` document (category-specific specifications)
- `images` array
- `searchMetadata`
- `updatedAt`

PostgreSQL remains authoritative for SKU, price and product status.

### Inventory — PostgreSQL

**inventory**
- `id` UUID primary key
- `product_id` UUID (external service identifier)
- `warehouse_id` UUID
- `available_quantity` integer
- `reserved_quantity` integer
- `updated_at`
- Unique (`product_id`, `warehouse_id`)

**inventory_reservations**
- `id`, `order_id`
- `status` (`RESERVED`, `COMMITTED`, `RELEASED`, `EXPIRED`)
- `expires_at`, `created_at`

**inventory_reservation_items**
- `id`, `reservation_id`, `product_id`, `quantity`

Use atomic conditional updates or row-level locks to prevent overselling.

### Order — PostgreSQL

**orders**
- `id` UUID primary key
- `customer_id` UUID
- `status` (`PENDING_PAYMENT`, `CONFIRMED`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED`, `PAYMENT_FAILED`)
- `subtotal`, `tax_amount`, `shipping_amount`, `total_amount` numeric(12,2)
- `currency` char(3)
- `idempotency_key`
- `created_at`, `updated_at`

Add a uniqueness constraint for the appropriate customer/idempotency-key scope.

**order_items**
- `id`, `order_id`, `product_id`
- `sku_snapshot`, `product_name_snapshot`
- `unit_price` numeric(12,2)
- `quantity`, `line_total` numeric(12,2)

Store snapshots so catalog edits do not change historical orders.

### Payment — PostgreSQL

**payments**
- `id`, `order_id`, `customer_id`
- `provider`, `provider_payment_id` unique nullable
- `status` (`CREATED`, `PENDING`, `AUTHORIZED`, `CAPTURED`, `FAILED`, `CANCELLED`, `PARTIALLY_REFUNDED`, `REFUNDED`)
- `amount` numeric(12,2), `currency` char(3)
- `created_at`, `updated_at`

**payment_events**
- `id`, `provider_event_id` unique, `payment_id`
- `event_type`, `processed_at`, `payload_reference`

**refunds**
- `id`, `payment_id`, `provider_refund_id`
- `amount` numeric(12,2)
- `status` (`REQUESTED`, `PENDING`, `SUCCEEDED`, `FAILED`)
- `reason`, `created_at`, `updated_at`

**idempotency_records**
- `id`, `key` unique, `request_hash`
- `response_status`, `response_body` JSONB
- `created_at`, `expires_at`

Never store PAN, CVV or raw card details.

### Notification

A notification record should include `id`, `recipient`, `channel`, `template`, `status`, `attempt_count`, `related_entity_id`, `created_at`, `updated_at`.

### Outbox

Each event-producing service can have an `outbox_events` table:
- `id`, `aggregate_type`, `aggregate_id`, `event_type`
- `payload` JSONB
- `created_at`, `published_at`

Add indexes based on query patterns: customer/date for orders, order ID for payments, provider event ID, SKU and product/warehouse for inventory.

## 6. API specifications

Use versioned REST endpoints: `/api/v1/...`. Enforce authentication and authorization in the backend.

### Identity

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/auth/register` | Register |
| POST | `/api/v1/auth/login` | Login |
| POST | `/api/v1/auth/refresh` | Refresh tokens |
| POST | `/api/v1/auth/logout` | Revoke session |
| GET | `/api/v1/users/me` | Current profile |

### Catalog

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/products` | List/search |
| GET | `/api/v1/products/:id` | Product details |
| POST | `/api/v1/admin/products` | Create product |
| PATCH | `/api/v1/admin/products/:id` | Update product |
| GET | `/api/v1/categories` | List categories |

### Cart

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/cart` | Get cart |
| POST | `/api/v1/cart/items` | Add item |
| PATCH | `/api/v1/cart/items/:itemId` | Change quantity |
| DELETE | `/api/v1/cart/items/:itemId` | Remove item |
| DELETE | `/api/v1/cart` | Clear cart |

### Inventory

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/inventory/:productId` | Check stock |
| POST | Internal `/reservations` | Reserve stock |
| POST | Internal `/reservations/:id/commit` | Commit reservation |
| POST | Internal `/reservations/:id/release` | Release reservation |
| PATCH | `/api/v1/admin/inventory/:productId` | Adjust stock |

### Orders

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/orders` | Create order |
| GET | `/api/v1/orders` | Customer order list |
| GET | `/api/v1/orders/:id` | Order details |
| POST | `/api/v1/orders/:id/cancel` | Request cancellation |

Require `Idempotency-Key` on order creation. Repeating the same key and same request returns the original result; reusing it with a different request body should be rejected.

Example request:

```json
{
  "items": [{ "productId": "uuid-product-1", "quantity": 2 }],
  "shippingAddress": {
    "fullName": "Example Customer",
    "line1": "Example Road",
    "city": "Mumbai",
    "state": "Maharashtra",
    "postalCode": "400001",
    "country": "IN"
  }
}
```

Example response:

```json
{
  "orderId": "uuid-order-1",
  "status": "PENDING_PAYMENT",
  "totalAmount": "2499.00",
  "currency": "INR"
}
```

### Payments

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/payments` | Initiate payment |
| GET | `/api/v1/payments/:id` | Payment status |
| POST | `/api/v1/payments/:id/refunds` | Full/partial refund |
| POST | `/api/v1/webhooks/payments/:provider` | Provider webhook |

Webhook requirements:
- Verify provider signature.
- Deduplicate using provider event ID.
- Persist event before acknowledging it.
- Process state transitions idempotently.
- Never trust a frontend success message as proof of payment.

### Admin

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/admin/orders` | Search orders |
| GET | `/api/v1/admin/payments` | View payments |
| POST | `/api/v1/admin/orders/:id/cancel` | Admin cancellation |
| POST | `/api/v1/admin/payments/:id/refunds` | Admin refund |

### API conventions

- DTO validation and consistent error formats
- Pagination for list endpoints
- ISO 8601 timestamps and explicit currency codes
- Decimal/numeric monetary values, never floating-point
- Request/correlation IDs
- Swagger/OpenAPI documentation
- Internal service endpoints are not publicly exposed

## 7. Next.js frontend plan

### Customer pages
- `/` — Home/product discovery
- `/products` — Listing and search
- `/products/[id]` — Product details
- `/cart` — Cart
- `/checkout` — Address and payment
- `/orders` — Order history
- `/orders/[id]` — Tracking
- `/login`, `/register` — Authentication

### Admin pages
- `/admin` — Overview
- `/admin/products` — Product management
- `/admin/inventory` — Stock management
- `/admin/orders` — Order management
- `/admin/payments` — Payment/refund history

Use server components for suitable initial reads and client components for interactive forms/cart. Backend authorization must protect privileged operations; hiding UI is not authorization.

## 8. Monorepo folder structure

```text
ecommerce-platform/
├── apps/
│   ├── web/
│   ├── api-gateway/
│   ├── identity-service/
│   ├── catalog-service/
│   ├── cart-service/
│   ├── inventory-service/
│   ├── order-service/
│   ├── payment-service/
│   └── notification-service/
├── packages/
│   ├── contracts/
│   ├── eslint-config/
│   ├── tsconfig/
│   └── test-utils/
├── infrastructure/
│   ├── docker/
│   ├── aws/
│   └── monitoring/
├── docs/
│   ├── architecture/
│   ├── api/
│   └── decisions/
├── .github/workflows/
├── docker-compose.yml
├── package.json
└── README.md
```

Suggested internal structure for each NestJS service:

```text
src/
├── modules/
│   └── feature/
│       ├── application/
│       ├── domain/
│       ├── infrastructure/
│       ├── presentation/
│       └── feature.module.ts
├── common/
├── config/
├── database/
├── messaging/
├── health/
├── app.module.ts
└── main.ts
```

Share stable contracts and tooling, not cross-service business entities.

## 9. Implementation roadmap

### Phase 1 — Foundation and design
**Deliverable:** Microservice structure and local development foundation using the user-provided Neon PostgreSQL database.

- Confirm service boundaries and data ownership; keep services independently runnable.
- Create the monorepo and workspace tooling, with a Next.js app, API gateway, and separate NestJS catalog, inventory, order, and payment service skeletons. Add other services in later phases as needed.
- Connect to the user-provided Neon PostgreSQL database through one `DATABASE_URL` for local development. Keep tables and migrations owned by each service, and use service-specific URL overrides when assigning separate databases or schemas and credentials.
- Configure TypeScript, linting, formatting and environment validation.
- Add Docker Compose for application services and any necessary local dependencies; do not run PostgreSQL in Docker. Defer MongoDB and Redis until needed.
- Provide a secret-free environment example and keep database credentials out of source control.
- Add health endpoints and structured logging.
- Write architecture decision records.
- Add Swagger to gateway and service APIs.

**Acceptance:** Apps build/start locally, each service has a health endpoint, the PostgreSQL-backed services can connect to the configured Neon database, and secrets are not committed.

### Phase 2 — Catalog and inventory
**Deliverable:** Browsable seeded products and inventory reservations backed by PostgreSQL.

- Product/category APIs
- Stock lookup and internal reservation, commit, and release operations
- Migrations, constraints, indexes
- Integration tests for concurrent stock updates and reservation retries

**Acceptance:** Catalog products can be browsed through the gateway. Repeated reservation requests are safe, and concurrent requests cannot oversell stock.

### Phase 3 — Orders and mock payments
**Deliverable:** An order can be placed and completed using a mock payment.

- Order creation with a required idempotency key, order history, and saga coordination
- Persisted mock payment attempts, with stock committed on success and released on failure or expiry
- Recovery of interrupted checkout operations

**Acceptance:** The demo customer can complete a mock purchase through the gateway. Retries preserve one order and one payment attempt, and failed or expired payments release stock.

Later payment work includes the following.

- Payment attempts and signed webhook verification
- Idempotency and duplicate-event handling
- SQS, retries and dead-letter queues
- Transactional outbox and consumers
- Reservation expiry and compensation
- Full/partial refunds
- Reconciliation job

**Acceptance for later payment work:** Duplicate webhooks do not duplicate financial actions, and refund totals cannot exceed the captured amount.

### Phase 4 — Frontend
**Deliverable:** End-to-end customer and admin experiences.

- Storefront, authentication, listing and details
- Cart and checkout
- Payment status and order tracking
- Admin product, inventory, order and refund pages
- Loading, empty, validation and error states
- Responsive UI

**Acceptance:** Customer can complete the sandbox purchase flow and admin can manage catalog/stock and eligible refunds.

### Phase 5 — AWS, CI/CD and observability
**Deliverable:** Repeatable cloud deployment.

- Containerize deployable apps
- GitHub Actions for lint, test, build and image publishing
- Provision AWS networking and runtime
- Deploy to ECS Fargate initially (EKS is an optional advanced extension)
- Use RDS PostgreSQL, managed MongoDB hosting, ElastiCache and SQS
- Secrets Manager/Parameter Store
- CloudWatch logs/metrics and Prometheus/Grafana dashboards
- Alarms, health checks and rollback

**Acceptance:** CI runs on merge; deployment is repeatable; latency, error rate, service health and queue depth are visible.

### Phase 6 — Performance, security and interview readiness
**Deliverable:** Demonstrable production engineering.

- Load tests for catalog and order APIs
- Slow SQL analysis and justified indexes
- Connection pooling and pagination
- Rate limiting and abuse protection
- Auth/security/secrets review
- Distributed tracing and correlation IDs
- Failure and recovery tests
- Incident runbooks and architecture documentation

**Acceptance:** Load-test results, failure tests and operational documentation are available.

## 10. Suggested 8-week schedule

| Week | Focus | Deliverable |
|---|---|---|
| 1 | Phase 1 foundation | Monorepo, service skeletons, local infrastructure |
| 2 | Identity + catalog | Auth and product APIs |
| 3 | Cart + inventory | Cart and safe stock operations |
| 4 | Orders | Order lifecycle and idempotency |
| 5 | Payments | Sandbox payments and webhooks |
| 6 | Messaging + frontend | SQS workflows and customer journey |
| 7 | AWS + CI/CD | First cloud deployment |
| 8 | Observability + hardening | Dashboards, load tests, documentation |

This is a first-pass schedule alongside a full-time job; adjust based on available study time.

## 11. Testing strategy

- Unit: domain rules, calculations, state transitions
- Integration: repositories, transactions, message handlers
- Contract: API and event compatibility
- End-to-end: register → browse → cart → order → pay → confirm
- Failure: duplicate requests/webhooks, payment timeout, unavailable stock, retries and DLQ
- Load: product reads, cart updates and order creation

Every critical workflow should have success-path and failure-path tests.

## 12. Interview topics to prepare

1. Why microservices rather than a modular monolith?
2. How does each service own its data?
3. How does a Saga coordinate order, inventory and payment?
4. How do idempotency keys prevent duplicate operations?
5. How do you prevent inventory overselling?
6. Why use a transactional outbox?
7. How do SQS retries and DLQs work?
8. How are payment webhooks verified and deduplicated?
9. How do partial refunds work?
10. How does payment reconciliation work?
11. How do you find slow PostgreSQL queries?
12. How do you monitor latency, errors and queue backlog?
13. How would you scale for a high-traffic sale?
14. What happens when a service is unavailable?

## 13. Scope decisions and trade-offs

- PostgreSQL is the source of truth for orders, payments, inventory and core product pricing.
- MongoDB is used only for a justified document use case; it is not mandatory in every service.
- Redis supports cache/cart/session or short-lived coordination, not financial transaction truth.
- Start with SQS. Add Kinesis later if high-volume event streaming/analytics is genuinely needed.
- Start with ECS Fargate to reduce operational overhead; use EKS only if Kubernetes is a specific learning goal.
- Use sandbox/mock payments only.
- Deliver the complete order flow before expanding infrastructure.

## 14. Definition of done

A reviewer can clone the repository, follow the README, run the platform locally, register a customer, browse products, add items to cart, place an order, complete a sandbox payment, see the order confirmed, request a refund and inspect logs/metrics.

The repository includes architecture diagrams, API documentation, migrations, automated tests, CI/CD workflows, AWS deployment instructions and known limitations.
