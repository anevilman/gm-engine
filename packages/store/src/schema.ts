import type { Database } from "bun:sqlite";
import { SCHEMA_VERSION } from "@gm-engine/core";

export const SNAPSHOT_EVERY = 200;

export class UnsupportedSchemaError extends Error {
  readonly reason = "unsupportedSchema" as const;
  readonly found: number;
  readonly supported = SCHEMA_VERSION;
  constructor(found: number) {
    super(`unsupportedSchema: file is schema ${found}, expected ${SCHEMA_VERSION}`);
    this.name = "UnsupportedSchemaError";
    this.found = found;
  }
}

/** Tables from PLAN §5.1. `memories` arrives with Phase 2. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT,
  world_map_id TEXT NOT NULL,
  generation_flags TEXT NOT NULL DEFAULT '[]',
  links TEXT NOT NULL DEFAULT '[]'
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
  carried_by TEXT,
  state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY NOT NULL,
  parent_map_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  grid TEXT,
  background TEXT,
  notes TEXT NOT NULL,
  effects TEXT NOT NULL DEFAULT '[]',
  prompt TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  generation_tags TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'all',
  link_seq INTEGER NOT NULL DEFAULT 0,
  generation TEXT
);

CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  "order" TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  active INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  seq INTEGER PRIMARY KEY NOT NULL,
  state TEXT NOT NULL
);
`;

export function configureDatabase(db: Database, { create }: { create: boolean }): void {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  if (create) {
    db.exec(SCHEMA_SQL);
    db.exec("CREATE INDEX IF NOT EXISTS entities_carried_by ON entities (carried_by)");
    return;
  }
  const row = db.query("SELECT schema_version FROM campaign LIMIT 1").get() as { schema_version: number } | null;
  if (!row) {
    throw new UnsupportedSchemaError(0);
  }
  if (row.schema_version !== SCHEMA_VERSION) {
    throw new UnsupportedSchemaError(row.schema_version);
  }
}

export function vacuumInto(db: Database, dest: string): void {
  const escaped = dest.replaceAll("\\", "/").replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
}
