ALTER TABLE users ADD COLUMN removed_at TEXT CHECK (
  removed_at IS NULL OR (system_account=0 AND active=0 AND google_sub IS NULL AND expected_sub IS NULL AND last_login IS NULL)
);

ALTER TABLE staff ADD COLUMN removed_at TEXT CHECK (
  removed_at IS NULL OR (active=0 AND serves_orders=0)
);
