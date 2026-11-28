import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, createEngineTrace, type Command, type CommandEnvelope } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function player(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

describe("store trace", () => {
  test("a rejected prone Stride keeps the event log and matches rebuild", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-trace-"));
    dirs.push(dir);
    const store = CampaignStore.create(dir, "camp", "Trace");
    expect(
      store.apply(
        player(
          {
            kind: "createMap",
            parentMapId: "world",
            name: "Pit",
            mapKind: "battlemap",
            grid: { cols: 12, rows: 8, squareFt: 5, blocked: [] },
          },
          "pit",
        ),
      ).ok,
    ).toBe(true);
    expect(
      store.apply(
        player(
          {
            kind: "spawnEntity",
            from: { templateId: "fighter" },
            at: { kind: "map", mapId: "map_pit", at: { x: 0, y: 0 } },
            name: "Fighter",
          },
          "f",
        ),
      ).ok,
    ).toBe(true);
    expect(store.apply(player({ kind: "startActivity", activity: "drop-prone", actor: "ent_f", targets: [] }, "down")).ok).toBe(true);
    const version = store.getState().version;
    const count = store.eventsAfter(0).length;
    const collector = createEngineTrace();
    const denied = store.apply(
      player({ kind: "startActivity", activity: "stride", actor: "ent_f", targets: [], params: { x: 1, y: 0 } }, "stride"),
      { trace: collector.trace },
    );
    expect(denied.ok).toBe(false);
    expect(store.getState().version).toBe(version);
    expect(store.eventsAfter(0)).toHaveLength(count);
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    expect(collector.entries.some((entry) => entry.kind === "before" && entry.op === "forbid" && entry.outcome === "prone")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "reject" && entry.reason === "invariant" && entry.detail === "prone")).toBe(true);
    store.close();
  });
});
