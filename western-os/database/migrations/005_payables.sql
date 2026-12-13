ALTER TABLE purchases ADD COLUMN due_on TEXT;
CREATE TABLE purchase_payments (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id), cents INTEGER NOT NULL CHECK(cents>0),
  method TEXT NOT NULL CHECK(method IN ('cash','card','transfer')), paid_on TEXT NOT NULL,
  reference TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX purchase_payments_history ON purchase_payments(purchase_id,id);
ALTER TABLE financial_transactions ADD COLUMN purchase_payment_id INTEGER REFERENCES purchase_payments(id);
CREATE UNIQUE INDEX finance_purchase_payment ON financial_transactions(purchase_payment_id) WHERE purchase_payment_id IS NOT NULL;
