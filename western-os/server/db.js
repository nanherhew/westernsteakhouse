import { DatabaseSync, backup } from 'node:sqlite';
import { chmodSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  return db;
}

export function migrate(db) {
  const folder = new URL('../database/migrations/', import.meta.url);
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  const check = db.prepare('SELECT 1 FROM migrations WHERE name=?');
  const insert = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of readdirSync(folder).filter(file => /^\d+_.+\.sql$/.test(file)).sort()) {
    transaction(db, () => {
      if (check.get(name)) return;
      db.exec(readFileSync(new URL(name, folder), 'utf8'));
      insert.run(name);
    });
  }
}

export function audit(db, user, action, entity, id = null, detail = null, outcome = 'ok') {
  db.prepare('INSERT INTO audit_logs(user_id,action,entity,entity_id,detail,outcome) VALUES (?,?,?,?,?,?)')
    .run(user?.id ?? null, action, entity, id === null ? null : String(id), detail === null ? null : JSON.stringify(detail), outcome);
}

export async function copyDatabase(db, destination) {
  mkdirSync(dirname(resolve(destination)), { recursive: true, mode: 0o700 });
  await backup(db, destination);
  chmodSync(destination, 0o600);
}
