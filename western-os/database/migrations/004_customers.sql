CREATE TABLE customers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), name TEXT NOT NULL,
  phone TEXT NOT NULL, phone_key TEXT NOT NULL, email TEXT NOT NULL, channel TEXT NOT NULL,
  address TEXT NOT NULL, notes TEXT NOT NULL, preferences TEXT NOT NULL, tags TEXT NOT NULL,
  marketing_consent INTEGER NOT NULL CHECK(marketing_consent IN (0,1)),
  consent_at TEXT, version INTEGER NOT NULL DEFAULT 1, anonymized_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX customers_phone ON customers(branch_id,phone_key) WHERE anonymized_at IS NULL;
ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id);
CREATE INDEX orders_customer ON orders(customer_id,state);
ALTER TABLE reservations ADD COLUMN customer_id INTEGER REFERENCES customers(id);
CREATE INDEX reservations_customer ON reservations(customer_id);

CREATE TABLE loyalty_rules (
  branch_id INTEGER PRIMARY KEY REFERENCES branches(id), spend_cents INTEGER NOT NULL CHECK(spend_cents>0),
  points INTEGER NOT NULL CHECK(points>0), starts_on TEXT NOT NULL, ends_on TEXT, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
CREATE TABLE loyalty_accounts (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL UNIQUE REFERENCES customers(id),
  qr_id_hash TEXT NOT NULL UNIQUE, lookup_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE loyalty_entries (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES loyalty_accounts(id), order_id INTEGER UNIQUE REFERENCES orders(id),
  points INTEGER NOT NULL CHECK(points<>0), type TEXT NOT NULL CHECK(type IN ('earned','adjusted','redeemed')),
  detail TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX loyalty_entries_history ON loyalty_entries(account_id,id DESC);
CREATE TABLE loyalty_rewards (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), name TEXT NOT NULL,
  description TEXT NOT NULL, points INTEGER NOT NULL CHECK(points>0), available INTEGER NOT NULL CHECK(available IN (0,1)),
  starts_on TEXT NOT NULL, ends_on TEXT, max_per_account INTEGER NOT NULL CHECK(max_per_account>0)
);
CREATE TABLE loyalty_redemptions (
  id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL UNIQUE REFERENCES loyalty_entries(id),
  reward_id INTEGER NOT NULL REFERENCES loyalty_rewards(id), account_id INTEGER NOT NULL REFERENCES loyalty_accounts(id),
  request_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX loyalty_redemptions_limit ON loyalty_redemptions(account_id,reward_id);
