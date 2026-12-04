CREATE TABLE orders.outbox (
    id uuid PRIMARY KEY,
    payload jsonb NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    failed_at timestamptz
);
CREATE INDEX orders_outbox_pending_idx ON orders.outbox (next_attempt_at, id)
    WHERE published_at IS NULL AND failed_at IS NULL;
