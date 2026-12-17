ALTER TABLE order_items ADD COLUMN wing_options TEXT CHECK(wing_options IS NULL OR json_valid(wing_options));
