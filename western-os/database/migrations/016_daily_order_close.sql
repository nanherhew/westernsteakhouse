ALTER TABLE users ADD COLUMN system_account INTEGER NOT NULL DEFAULT 0
  CHECK (system_account IN (0,1) AND (system_account=0 OR active=0));
CREATE UNIQUE INDEX daily_close_actor ON users(branch_id) WHERE system_account=1;

ALTER TABLE cash_sessions ADD COLUMN regularization_day TEXT CHECK (regularization_day IS NULL OR closed_at IS NOT NULL);
CREATE UNIQUE INDEX daily_cash_regularization ON cash_sessions(branch_id,regularization_day) WHERE regularization_day IS NOT NULL;

CREATE TABLE order_close_deferrals (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  deferred_on TEXT NOT NULL
);
CREATE INDEX orders_daily_close ON orders(branch_id,created_at) WHERE state NOT IN ('cancelled','closed');
