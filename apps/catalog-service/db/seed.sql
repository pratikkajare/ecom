INSERT INTO catalog.categories (id, name) VALUES
    ('10000000-0000-4000-8000-000000000001', 'Accessories'),
    ('10000000-0000-4000-8000-000000000002', 'Desk')
ON CONFLICT DO NOTHING;

INSERT INTO catalog.products (id, sku, name, description, category_id, price, currency, status) VALUES
    ('20000000-0000-4000-8000-000000000001', 'BAG-001', 'Canvas tote', 'A canvas bag with reinforced handles.', '10000000-0000-4000-8000-000000000001', 599.00, 'INR', 'ACTIVE'),
    ('20000000-0000-4000-8000-000000000002', 'DESK-001', 'Desk mat', 'A soft mat for a keyboard and mouse.', '10000000-0000-4000-8000-000000000002', 899.00, 'INR', 'ACTIVE'),
    ('20000000-0000-4000-8000-000000000003', 'DESK-002', 'Notebook', 'A ruled notebook with a hard cover.', '10000000-0000-4000-8000-000000000002', 299.00, 'INR', 'ACTIVE')
ON CONFLICT DO NOTHING;
