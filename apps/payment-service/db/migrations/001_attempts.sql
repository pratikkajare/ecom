CREATE TABLE payments.attempts (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL UNIQUE,
    amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    outcome text NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE')),
    created_at timestamptz NOT NULL DEFAULT now()
);
