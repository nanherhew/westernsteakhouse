ALTER TABLE order_items ADD COLUMN diner_number INTEGER CHECK(diner_number BETWEEN 1 AND 50);
