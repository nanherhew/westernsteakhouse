ALTER TABLE products DROP COLUMN photo_key;
ALTER TABLE product_variants DROP COLUMN photo_key;

CREATE TABLE order_edits (
  order_id INTEGER NOT NULL REFERENCES orders(id),
  order_version INTEGER NOT NULL CHECK(order_version > 1),
  editor_id INTEGER NOT NULL REFERENCES users(id),
  editor_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  changes TEXT NOT NULL CHECK(json_valid(changes)),
  edited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(order_id,order_version)
);

ALTER TABLE point_print_jobs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0);
CREATE INDEX point_print_revision ON point_print_jobs(order_id,revision);
