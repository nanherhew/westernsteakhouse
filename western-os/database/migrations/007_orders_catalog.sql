CREATE TABLE staff (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, position TEXT NOT NULL,
  serves_orders INTEGER NOT NULL CHECK(serves_orders IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id,name COLLATE NOCASE,position COLLATE NOCASE)
);
ALTER TABLE orders ADD COLUMN attendant_id INTEGER REFERENCES staff(id);
ALTER TABLE orders ADD COLUMN attendant_name TEXT NOT NULL DEFAULT '';

CREATE TABLE product_variants (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, price_cents INTEGER CHECK(price_cents >= 0), recipe_id INTEGER REFERENCES recipes(id),
  available INTEGER NOT NULL CHECK(available IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE UNIQUE INDEX product_variant_name ON product_variants(product_id,name COLLATE NOCASE) WHERE active=1;
ALTER TABLE order_items ADD COLUMN variant_id INTEGER REFERENCES product_variants(id);
ALTER TABLE order_items ADD COLUMN variant_recipe_id INTEGER REFERENCES recipes(id);

ALTER TABLE delivery_zones ADD COLUMN distance_m INTEGER CHECK(distance_m >= 0);
ALTER TABLE delivery_zones ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';
ALTER TABLE delivery_zones ADD COLUMN fee_configured INTEGER NOT NULL DEFAULT 1 CHECK(fee_configured IN (0,1));
ALTER TABLE delivery_zones ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
