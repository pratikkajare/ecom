CREATE TABLE notifications.inbox (
    event_id uuid PRIMARY KEY,
    customer_id uuid NOT NULL,
    order_id uuid NOT NULL,
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_by_customer_idx ON notifications.inbox (customer_id, created_at DESC, event_id);
