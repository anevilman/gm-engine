import type { Database } from "bun:sqlite";

export const SNAPSHOT_EVERY = 200;

/** Tables from PLAN §5.1. `memories` arrives with Phase 2. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL CHECK (license = 'ORC'),
  data TEXT NOT NULL,
  PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  source TEXT NOT NULL,
  actor TEXT NOT NULL,
  authority TEXT NOT NULL,
  command TEXT NOT NULL,
  patches TEXT NOT NULL,
  inverse_patches TEXT NOT NULL,
  caused_by INTEGER,
  dice TEXT
);

CREATE TABLE IF NOT EXISTS event_perceivers (
  event_seq INTEGER NOT NULL,
  entity_id TEXT NOT NULL,
  PRIMARY KEY (event_seq, entity_id),
  FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS event_perceivers_entity_id ON event_perceivers (entity_id);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  template_id TEXT,
  template_version INTEGER,
  map_id TEXT,
  x INTEGER,
  y INTEGER,
  state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  grid TEXT,
  notes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  "order" TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  turn TEXT NOT NULL,
  active INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  seq INTEGER PRIMARY KEY NOT NULL,
  state TEXT NOT NULL
);
`;

export function configureDatabase(db: Database): void {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA_SQL);
}

export function vacuumInto(db: Database, dest: string): void {
  const escaped = dest.replaceAll("\\", "/").replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
}
