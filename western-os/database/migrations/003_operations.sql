CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, contact TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL,
  address TEXT NOT NULL, terms TEXT NOT NULL, notes TEXT NOT NULL,
  UNIQUE (branch_id, name COLLATE NOCASE)
);
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id), folio TEXT NOT NULL, purchased_on TEXT NOT NULL,
  total_cents INTEGER NOT NULL CHECK(total_cents >= 0), method TEXT, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (branch_id,supplier_id,folio)
);
CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), quantity REAL NOT NULL,
  price_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL,
  unit TEXT NOT NULL, lot TEXT NOT NULL, expires_on TEXT
);
CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), quantity REAL NOT NULL CHECK(quantity <> 0),
  type TEXT NOT NULL, detail TEXT NOT NULL, purchase_id INTEGER REFERENCES purchases(id), order_id INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX inventory_by_ingredient ON inventory_movements(branch_id,ingredient_id,id DESC);
CREATE TABLE products (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  recipe_id INTEGER REFERENCES recipes(id), available INTEGER NOT NULL, published INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, UNIQUE(branch_id,name COLLATE NOCASE)
);
CREATE TABLE delivery_zones (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, fee_cents INTEGER NOT NULL CHECK(fee_cents >= 0), active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch_id,name COLLATE NOCASE)
);
CREATE TABLE restaurant_tables (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, area TEXT NOT NULL, seats INTEGER NOT NULL CHECK(seats > 0), UNIQUE(branch_id,name COLLATE NOCASE)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), source TEXT NOT NULL,
  channel TEXT NOT NULL, state TEXT NOT NULL, table_id INTEGER REFERENCES restaurant_tables(id),
  contact_name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, notes TEXT NOT NULL, method TEXT NOT NULL,
  delivery_zone_id INTEGER REFERENCES delivery_zones(id), fee_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  tracking_hash TEXT UNIQUE, tracking_expires INTEGER, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, version INTEGER NOT NULL DEFAULT 1, UNIQUE(branch_id, request_id)
);
CREATE INDEX orders_active ON orders(branch_id,state,id DESC);
CREATE UNIQUE INDEX one_open_table ON orders(table_id) WHERE table_id IS NOT NULL AND state NOT IN ('cancelled','closed');
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, quantity INTEGER NOT NULL, price_cents INTEGER NOT NULL, cost_cents INTEGER,
  recipe_snapshot TEXT, notes TEXT NOT NULL
);
CREATE TABLE order_history (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), state TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id), reason TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX order_items_by_order ON order_items(order_id);
CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), open_by INTEGER NOT NULL REFERENCES users(id),
  opening_cents INTEGER NOT NULL, opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  close_by INTEGER REFERENCES users(id), closed_at TEXT, counted_cents INTEGER, expected_cents INTEGER, notes TEXT
);
CREATE UNIQUE INDEX one_open_cash_session ON cash_sessions(branch_id) WHERE closed_at IS NULL;
CREATE TABLE payments (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id),
  method TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents > 0), tip_cents INTEGER NOT NULL CHECK(tip_cents >= 0),
  reference TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX payments_by_order ON payments(order_id);
CREATE TABLE financial_transactions (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  type TEXT NOT NULL CHECK(type IN ('income','expense')), category TEXT NOT NULL, description TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK(cents > 0), booked_on TEXT NOT NULL, method TEXT NOT NULL,
  order_payment_id INTEGER UNIQUE REFERENCES payments(id), purchase_id INTEGER UNIQUE REFERENCES purchases(id),
  user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX finance_period ON financial_transactions(branch_id,booked_on);
CREATE TABLE reservations (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, phone TEXT NOT NULL, booked_on TEXT NOT NULL, booked_time TEXT NOT NULL,
  guests INTEGER NOT NULL, notes TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
  table_id INTEGER REFERENCES restaurant_tables(id), version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX reservations_calendar ON reservations(branch_id,booked_on,booked_time);
CREATE TABLE contact_requests (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL, contact TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
