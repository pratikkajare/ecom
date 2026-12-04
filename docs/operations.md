# Deployment and operations

The storefront is the public entry point. It uses a fixed, same-origin API proxy and an HttpOnly session cookie. The gateway verifies the session with Identity, enforces the admin role, and passes the verified customer ID on internal calls. Keep direct service access private. Restrict the gateway and internal ports to trusted workloads.

```mermaid
flowchart LR
    Browser --> Web
    Web --> Gateway
    Gateway --> Identity
    Gateway --> Catalog
    Gateway --> Inventory
    Gateway --> Orders
    Gateway --> Payments
    Gateway --> Notifications
    Orders --> Catalog
    Orders --> Inventory
    Orders --> Payments
    Payments --> OutcomeQueue
    OutcomeQueue --> Orders
    Orders --> NoticeQueue
    Payments --> NoticeQueue
    NoticeQueue --> Notifications
```

Each data-owning service uses its own Neon schema. The order service saves the payment decision before making external calls. A retry can resume after a lost response from inventory or payment. Inventory records a terminal checkout rejection so a delayed retry cannot reserve stock for an order already marked out of stock. The recovery job also expires unpaid orders and retains the original deadline after interruptions.

Signed mock webhooks persist the event and outbox entry in one transaction. Workers retry outbox publication, and queue consumers acknowledge only after processing. The order state machine and notification inbox handle duplicates. Refunds lock the captured payment while checking previous refunds and recording the new mock refund. No external payment processor is required.

## AWS setup

The manual **Publish and deploy to ECS** workflow builds and publishes an image for each service to ECR. The stack creates a VPC with two subnets, an HTTPS load balancer, private Cloud Map service names, ECS Fargate tasks, SQS queues, dead-letter queues, and CloudWatch dashboards and alarms. App tasks have outbound access to Neon. Security groups allow public ingress to the HTTPS listener and private ingress to the service ports. Configure an SNS subscription using the alerts topic output if notifications should reach an operator.

Create a GitHub Actions environment called `aws` with the following variables.

| Variable | Value |
| --- | --- |
| `AWS_REGION` | Region for ECS, ECR, the certificate, and application secrets |
| `AWS_ROLE_ARN` | IAM role trusted by GitHub OIDC for this repository and environment |
| `STACK_NAME` | CloudFormation stack name |
| `DATABASE_SECRET_ARN` | Secrets Manager ARN for the complete Neon connection string |
| `WEBHOOK_SECRET_ARN` | Secrets Manager ARN for the mock signing secret |
| `PUBLIC_DOMAIN` | Storefront name covered by the certificate |
| `CERTIFICATE_ARN` | Issued ACM certificate for the store domain |
| `HOSTED_ZONE_ID` | Route 53 hosted zone for the domain |

The deploy role needs permission to publish ECR images, deploy CloudFormation, and run the ECS migration task. The workflow runs migrations from the candidate image before rolling out the new services. First deployment creates infrastructure with the services scaled to zero until migrations succeed. For a demo deployment, keep the default desired count of one task per service. CloudWatch and ECS report failures and the ECS deployment circuit breaker rolls back a failed rollout.

The stack provisions billable resources. Delete the dedicated stack and remove its image repositories when the demo is retired. Retain the Neon database and secrets according to the environment's data policy.

## Incident checks

- **Catalog or checkout unavailable.** Follow the response's `X-Request-Id` across service logs. Verify service readiness and schemas, then check the gateway's upstream connection and the service task status. Check Neon connection limits before increasing worker counts.
- **Checkout stalled.** Read the order status and inspect the order service logs for retry messages. Resume using the existing order ID and idempotency key. Orders in `PROCESSING_PAYMENT` retain their decision while the worker reconciles stock. Compare the order, payment attempt, and reservation through their owning services before any manual change.
- **Queue backlog or dead letters.** Inspect the failing event ID and the consumer's error logs. Resolve the cause before redriving from the dead-letter queue. For an event that never reached the queue, inspect the producing service's outbox entry and reset its retry state only after identifying the failed delivery.
- **Bad release.** Check CloudFormation events and task health. Roll back using the last known-good image tag and keep migrations compatible with the older application. Migrations are additive and run separately from the web tasks.

CloudWatch covers load-balancer latency, response errors, unhealthy web targets, and queue depth. For Compose, Grafana shows NestJS response rate, error rate, mean duration, and scrape health. The in-memory gateway rate limit is per process and protects local and single-task use. For larger deployments, choose a shared ingress limit.

## Load and SQL analysis

On a test deployment with seeded products, run the catalog load script.

```bash
ECOM_LOAD_REQUESTS=100 ECOM_LOAD_CONCURRENCY=5 pnpm load
```

For an order trial, set `ECOM_LOAD_ORDER_PRODUCT` to a seeded test product UUID and `ECOM_LOAD_TOKEN` to the test customer's bearer token. Each trial reserves one unit and records a mock decline to release it. It creates order history, so use a separate Neon test branch. The script records response status counts, throughput, and p50 and p95 latency. In CI, the isolated suite tests checkout against PostgreSQL without accessing the live database.

To investigate catalog browsing, use `EXPLAIN (ANALYZE, BUFFERS)` on a test database with realistic catalog sizes. Compare the ordering plan for the active-products index against searches with a category or substring filter. The tiny seed catalog can favor a sequential scan. The orders schema indexes recent orders per customer and due recovery work. Measure actual query plans before adding more indexes.

An isolated run with four concurrent clients completed 100 of 100 catalog reads at 7 ms p95 and 20 of 20 checkout and decline flows at 94 ms p95. The catalog plan used a bitmap scan on the active-product index followed by sorting. This baseline uses in-process service calls and a disposable PostgreSQL engine. Measure network and database latency again on the Neon-backed deployment.

A local Compose smoke run against Neon completed 20 of 20 catalog reads at 369 ms p95 and 6 of 6 checkout and decline flows at 6.8 seconds p95 with two concurrent clients. Every declined checkout returned its reserved stock. These small samples measure the local network path to Neon and the full sequence of API calls. Establish a separate baseline on ECS before setting production latency targets.
