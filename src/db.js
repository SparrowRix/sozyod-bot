import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY,          -- Telegram user id
  first_name      TEXT,
  created_at      INTEGER NOT NULL,
  mode            TEXT NOT NULL DEFAULT 'mixed', -- card | choice | type | mixed
  new_per_day     INTEGER NOT NULL DEFAULT 10,
  remind_enabled  INTEGER NOT NULL DEFAULT 1,
  remind_time     TEXT NOT NULL DEFAULT '09:00', -- mahalliy vaqt
  last_remind_date TEXT,
  new_date        TEXT,                          -- yangi so'zlar hisobi qaysi kunniki
  new_count       INTEGER NOT NULL DEFAULT 0,
  streak          INTEGER NOT NULL DEFAULT 0,
  last_study_date TEXT
);

CREATE TABLE IF NOT EXISTS decks (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deck_words (
  id          INTEGER PRIMARY KEY,
  deck_id     INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  word        TEXT NOT NULL,
  translation TEXT NOT NULL,
  UNIQUE (deck_id, word, translation)
);

CREATE TABLE IF NOT EXISTS user_decks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, deck_id)
);

CREATE TABLE IF NOT EXISTS cards (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word        TEXT NOT NULL,
  translation TEXT NOT NULL,
  deck_id     INTEGER REFERENCES decks(id) ON DELETE SET NULL,
  box         INTEGER NOT NULL DEFAULT 0,
  due_at      INTEGER,
  created_at  INTEGER NOT NULL,
  reviewed_at INTEGER,
  UNIQUE (user_id, word, translation)
);
CREATE INDEX IF NOT EXISTS cards_due ON cards (user_id, box, due_at);

CREATE TABLE IF NOT EXISTS reviews (
  id      INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INTEGER,
  at      INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  mode    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_user_at ON reviews (user_id, at);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  // SQLite'ning lower() va LIKE'i faqat lotin harflarini biladi; kirillcha uchun o'zimizniki.
  db.function('ulower', { deterministic: true }, (s) => (s === null ? null : String(s).toLowerCase()));
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Ustun qo'shish (bor bo'lsa — hech narsa qilmaydi). */
function addColumn(db, table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

function migrate(db) {
  // v1.1: TOG usuli — obraz (tasvir) va garmonizatsiya (tovush bo'yicha bog'lovchi ibora).
  for (const t of ['cards', 'deck_words']) {
    addColumn(db, t, 'imagery', 'TEXT');
    addColumn(db, t, 'mnemonic', 'TEXT');
  }
}

/** Tranzaksiya ichida bajarish. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
