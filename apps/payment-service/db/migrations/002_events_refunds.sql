CREATE TABLE payments.webhook_events (
    id uuid PRIMARY KEY,
    payload_hash text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments.refunds (
    id uuid PRIMARY KEY,
    attempt_id uuid NOT NULL REFERENCES payments.attempts (id),
    idempotency_key text NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (attempt_id, idempotency_key)
);

CREATE TABLE payments.outbox (
    id uuid PRIMARY KEY,
    payload jsonb NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    failed_at timestamptz
);
CREATE INDEX payments_outbox_pending_idx ON payments.outbox (next_attempt_at, id)
    WHERE published_at IS NULL AND failed_at IS NULL;
