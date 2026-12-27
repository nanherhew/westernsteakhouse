CREATE TABLE point_test_jobs (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  part INTEGER NOT NULL CHECK(part > 0),
  printer_suffix TEXT NOT NULL,
  content TEXT NOT NULL CHECK(length(content) BETWEEN 100 AND 4096),
  request_key TEXT NOT NULL UNIQUE,
  terminal_id TEXT,
  action_id TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sent','printed','failed','cancelled')),
  next_attempt_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX point_test_active ON point_test_jobs(printer_suffix,id) WHERE state IN ('queued','sent');
