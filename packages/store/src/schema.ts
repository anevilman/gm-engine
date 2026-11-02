import type { Database } from "bun:sqlite";

export const SNAPSHOT_EVERY = 200;

/** Tables from PLAN §5.1. `memories` arrives with Phase 2. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT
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
  parent_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  grid TEXT,
  notes TEXT NOT NULL,
  effects TEXT NOT NULL DEFAULT '[]'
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

interface EntityCol {
  name: string;
}

function migrateV1toV2(db: Database, schemaVersion: number): void {
  const cols = db.query("PRAGMA table_info(entities)").all() as EntityCol[];
  const hasCarried = cols.some((col) => col.name === "carried_by");
  if (!hasCarried) {
    db.exec("ALTER TABLE entities ADD COLUMN carried_by TEXT");
    const entities = db.query("SELECT id, state FROM entities").all() as { id: string; state: string }[];
    const update = db.query("UPDATE entities SET carried_by = ? WHERE id = ?");
    for (const entity of entities) {
      let carried: string | null = null;
      try {
        const parsed = JSON.parse(entity.state) as { location?: { kind?: string; by?: string } };
        if (parsed.location?.kind === "carried" && typeof parsed.location.by === "string") {
          carried = parsed.location.by;
        }
      } catch {
        carried = null;
      }
      update.run(carried, entity.id);
    }
  }
  if (schemaVersion < 2) {
    db.run("UPDATE campaign SET schema_version = 2");
  }
}

function migrateV2toV3(db: Database, schemaVersion: number): void {
  const cols = db.query("PRAGMA table_info(campaign)").all() as EntityCol[];
  const hasPending = cols.some((col) => col.name === "pending");
  if (!hasPending) {
    db.exec("ALTER TABLE campaign ADD COLUMN pending TEXT");
  }
  if (schemaVersion < 3) {
    db.run("UPDATE campaign SET schema_version = 3");
  }
}

function migrateV3toV4(db: Database, schemaVersion: number): void {
  const cols = db.query("PRAGMA table_info(maps)").all() as EntityCol[];
  const hasEffects = cols.some((col) => col.name === "effects");
  if (!hasEffects) {
    db.exec("ALTER TABLE maps ADD COLUMN effects TEXT NOT NULL DEFAULT '[]'");
  }
  if (schemaVersion < 4) {
    db.run("UPDATE campaign SET schema_version = 4");
  }
}

function migrateV4toV5(db: Database, schemaVersion: number): void {
  if (schemaVersion < 5) {
    db.run("UPDATE campaign SET schema_version = 5");
  }
}

/** Additive migrations. Wrapped in a transaction so a failure leaves the file unchanged. */
export function migrateSchema(db: Database): void {
  const row = db.query("SELECT schema_version FROM campaign LIMIT 1").get() as { schema_version: number } | null;
  if (!row) {
    return;
  }
  const tx = db.transaction(() => {
    migrateV1toV2(db, row.schema_version);
    const afterV2 = db.query("SELECT schema_version FROM campaign LIMIT 1").get() as { schema_version: number };
    migrateV2toV3(db, afterV2.schema_version);
    const afterV3 = db.query("SELECT schema_version FROM campaign LIMIT 1").get() as { schema_version: number };
    migrateV3toV4(db, afterV3.schema_version);
    const afterV4 = db.query("SELECT schema_version FROM campaign LIMIT 1").get() as { schema_version: number };
    migrateV4toV5(db, afterV4.schema_version);
  });
  tx();
}

export function configureDatabase(db: Database): void {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA_SQL);
  migrateSchema(db);
  db.exec("CREATE INDEX IF NOT EXISTS entities_carried_by ON entities (carried_by)");
}

export function vacuumInto(db: Database, dest: string): void {
  const escaped = dest.replaceAll("\\", "/").replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
}
