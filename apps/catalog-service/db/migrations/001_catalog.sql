CREATE TABLE catalog.categories (
    id uuid PRIMARY KEY,
    name text NOT NULL UNIQUE
);

CREATE TABLE catalog.products (
    id uuid PRIMARY KEY,
    sku text NOT NULL UNIQUE,
    name text NOT NULL,
    description text NOT NULL,
    category_id uuid NOT NULL REFERENCES catalog.categories (id),
    price numeric(12, 2) NOT NULL CHECK (price >= 0),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED'))
);

CREATE INDEX products_active_name_idx ON catalog.products (name, id) WHERE status = 'ACTIVE';
CREATE INDEX products_category_idx ON catalog.products (category_id);
