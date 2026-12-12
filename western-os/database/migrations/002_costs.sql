CREATE TABLE ingredients (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, category TEXT NOT NULL, brand TEXT NOT NULL, supplier TEXT NOT NULL,
  barcode TEXT NOT NULL, presentation TEXT NOT NULL, purchase_cents INTEGER NOT NULL CHECK(purchase_cents >= 0),
  purchase_quantity REAL NOT NULL CHECK(purchase_quantity > 0), purchase_unit TEXT NOT NULL,
  unit TEXT NOT NULL, conversion_factor REAL, waste_bps INTEGER NOT NULL CHECK(waste_bps BETWEEN 0 AND 9999),
  waste_reason TEXT NOT NULL, tax_bps INTEGER NOT NULL, purchased_on TEXT NOT NULL,
  min_stock REAL NOT NULL CHECK(min_stock >= 0), notes TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (branch_id, name COLLATE NOCASE)
);
CREATE TABLE ingredient_prices (
  id INTEGER PRIMARY KEY, ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  purchase_cents INTEGER NOT NULL, purchase_quantity REAL NOT NULL, purchase_unit TEXT NOT NULL,
  unit TEXT NOT NULL, conversion_factor REAL, waste_bps INTEGER NOT NULL, tax_bps INTEGER NOT NULL,
  purchased_on TEXT NOT NULL, source TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ingredient_prices_history ON ingredient_prices(ingredient_id, id DESC);
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), name TEXT NOT NULL,
  category TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('product','prep')), description TEXT NOT NULL,
  instructions TEXT NOT NULL, notes TEXT NOT NULL, portions REAL NOT NULL CHECK(portions > 0),
  sale_cents INTEGER NOT NULL CHECK(sale_cents >= 0), tax_bps INTEGER NOT NULL,
  extras_cents INTEGER NOT NULL, variable_cents INTEGER NOT NULL, target_bps INTEGER NOT NULL,
  food_target_bps INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (branch_id, name COLLATE NOCASE)
);
CREATE TABLE recipe_items (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id INTEGER REFERENCES ingredients(id), child_recipe_id INTEGER REFERENCES recipes(id),
  quantity REAL NOT NULL CHECK(quantity > 0), unit TEXT NOT NULL, basis TEXT NOT NULL CHECK(basis IN ('net','gross')),
  classification TEXT NOT NULL CHECK(classification IN ('food','other')),
  CHECK ((ingredient_id IS NULL) <> (child_recipe_id IS NULL))
);
CREATE INDEX recipe_item_recipe ON recipe_items(recipe_id);
CREATE TABLE recipe_versions (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id), version INTEGER NOT NULL,
  snapshot TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(recipe_id, version)
);
