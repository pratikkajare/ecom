CREATE TABLE orders.orders (
    id uuid PRIMARY KEY,
    customer_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    items jsonb NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    status text NOT NULL DEFAULT 'RESERVING'
        CHECK (status IN ('RESERVING', 'OUT_OF_STOCK', 'PENDING_PAYMENT', 'PROCESSING_PAYMENT',
                          'CONFIRMED', 'PAYMENT_FAILED', 'EXPIRED')),
    reservation_id uuid UNIQUE,
    payment_id uuid UNIQUE,
    payment_decision text CHECK (payment_decision IN ('SUCCESS', 'FAILURE', 'EXPIRE')),
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX orders_by_customer_idx ON orders.orders (customer_id, created_at DESC, id);
CREATE INDEX orders_recovery_idx ON orders.orders (next_attempt_at, id)
    WHERE status IN ('RESERVING', 'PENDING_PAYMENT', 'PROCESSING_PAYMENT');
