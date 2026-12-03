import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA_VERSION } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";
import { UnsupportedSchemaError } from "./schema.ts";

const OLD_SCHEMA = `
CREATE TABLE campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT
);
`;

describe("schema", () => {
  test("opening an older schema file is unsupportedSchema", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-old-schema-"));
    try {
      const campDir = join(dir, "old");
      mkdirSync(campDir);
      const file = join(campDir, "campaign.sqlite");
      const db = new Database(file);
      db.exec(OLD_SCHEMA);
      db.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state, pending) VALUES (?, ?, ?, ?, ?)",
        ["old", "Old", 18, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" }), null],
      );
      db.close();
      expect(() => CampaignStore.open(dir, "old")).toThrow(UnsupportedSchemaError);
      try {
        CampaignStore.open(dir, "old");
      } catch (error) {
        expect(error).toBeInstanceOf(UnsupportedSchemaError);
        expect((error as UnsupportedSchemaError).reason).toBe("unsupportedSchema");
        expect((error as UnsupportedSchemaError).found).toBe(18);
        expect((error as UnsupportedSchemaError).supported).toBe(19);
        expect((error as Error).message).toContain("unsupportedSchema");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a new campaign writes the current schema version", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-new-schema-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      const version = store.database().query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      expect(SCHEMA_VERSION).toBe(19);
      expect(version.schema_version).toBe(SCHEMA_VERSION);
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
