CREATE TABLE payment_returns (
 id INTEGER PRIMARY KEY, payment_id INTEGER NOT NULL REFERENCES payments(id),
 cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id), user_id INTEGER NOT NULL REFERENCES users(id),
 cents INTEGER NOT NULL CHECK (cents>0), tip_cents INTEGER NOT NULL CHECK(tip_cents>=0),
 reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX returns_by_payment ON payment_returns(payment_id);
ALTER TABLE financial_transactions ADD COLUMN return_id INTEGER REFERENCES payment_returns(id);
CREATE UNIQUE INDEX finance_returns ON financial_transactions(return_id) WHERE return_id IS NOT NULL;
CREATE VIEW cash_entries AS
 SELECT id AS payment_id, order_id,cash_session_id,method,cents,tip_cents,created_at FROM payments
 UNION ALL
 SELECT p.id,p.order_id,r.cash_session_id,p.method,-r.cents,-r.tip_cents,r.created_at
 FROM payment_returns r JOIN payments p ON r.payment_id=p.id;
CREATE INDEX sales_by_session ON payments(cash_session_id);
CREATE INDEX returns_by_session ON payment_returns(cash_session_id);
