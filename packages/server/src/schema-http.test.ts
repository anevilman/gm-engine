import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA_VERSION } from "@gm-engine/core";
import { createHandler } from "./handler.ts";

const OLD_SCHEMA = `
CREATE TABLE campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT
);
`;

describe("unsupported schema HTTP", () => {
  test("opening and /ws return unsupportedSchema JSON", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-http-schema-"));
    try {
      const campDir = join(tmp, "campaigns", "old");
      mkdirSync(campDir, { recursive: true });
      const db = new Database(join(campDir, "campaign.sqlite"));
      db.exec(OLD_SCHEMA);
      db.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state, pending) VALUES (?, ?, ?, ?, ?)",
        ["old", "Old", SCHEMA_VERSION - 1, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" }), null],
      );
      db.close();
      const handler = createHandler({
        dataDir: tmp,
        version: "0.0.0",
        homepageHtml: "<html></html>",
        debugHtml: "<html></html>",
        noticeText: "NOTICE",
      });
      const stateRes = await handler(new Request("http://127.0.0.1/api/campaigns/old/state"));
      expect(stateRes.status).toBe(409);
      const stateBody = (await stateRes.json()) as { ok: boolean; reason: string; found: number; supported: number };
      expect(stateBody).toEqual({
        ok: false,
        reason: "unsupportedSchema",
        found: SCHEMA_VERSION - 1,
        supported: SCHEMA_VERSION,
      });
      const wsRes = await handler(new Request("http://127.0.0.1/api/campaigns/old/ws"));
      expect(wsRes.status).toBe(409);
      const wsBody = (await wsRes.json()) as { reason: string; found: number; supported: number };
      expect(wsBody.reason).toBe("unsupportedSchema");
      expect(wsBody.found).toBe(SCHEMA_VERSION - 1);
      expect(wsBody.supported).toBe(SCHEMA_VERSION);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
