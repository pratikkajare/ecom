CREATE TABLE inventory.stock (
    product_id uuid PRIMARY KEY,
    available_quantity integer NOT NULL CHECK (available_quantity >= 0),
    reserved_quantity integer NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
    CHECK (available_quantity::bigint + reserved_quantity <= 2147483647)
);

CREATE TABLE inventory.reservations (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED', 'COMMITTED', 'RELEASED')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inventory.reservation_items (
    reservation_id uuid NOT NULL REFERENCES inventory.reservations (id),
    product_id uuid NOT NULL REFERENCES inventory.stock (product_id),
    quantity integer NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (reservation_id, product_id)
);
