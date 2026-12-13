CREATE TABLE businesses (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE branches (
  id INTEGER PRIMARY KEY, business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL, time_zone TEXT NOT NULL, UNIQUE (business_id, name)
);
INSERT INTO businesses VALUES (1, 'Western Steakhouse');
INSERT INTO branches VALUES (1, 1, 'Cárdenas', 'America/Mexico_City');

CREATE TABLE roles (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, builtin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE, permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '',
  google_sub TEXT UNIQUE, expected_sub TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  branch_id INTEGER NOT NULL REFERENCES branches(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login TEXT
);
CREATE TABLE user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role_id TEXT NOT NULL REFERENCES roles(id),
  PRIMARY KEY (user_id, role_id)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_challenges (token_hash TEXT PRIMARY KEY, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), action TEXT NOT NULL, entity TEXT NOT NULL,
  entity_id TEXT, detail TEXT, outcome TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE settings (
  branch_id INTEGER NOT NULL REFERENCES branches(id), key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(branch_id,key)
);
