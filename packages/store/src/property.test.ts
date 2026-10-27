import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, type Command, type CommandEnvelope, type WorldState } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function hasCycle(state: WorldState): boolean {
  for (const map of Object.values(state.maps)) {
    const seen = new Set<string>();
    let current: string | null = map.id;
    while (current !== null) {
      if (seen.has(current)) {
        return true;
      }
      seen.add(current);
      current = state.maps[current]?.parentId ?? null;
    }
  }
  return false;
}

function step(state: WorldState, roll: number, n: number): unknown {
  const maps = Object.values(state.maps);
  const entities = Object.values(state.entities);
  const map = maps[roll % maps.length];
  const kind = roll % 8;
  if (!map) {
    return { kind: "say", speaker: "gm", text: `n${n}` };
  }
  if (kind === 0) {
    return { kind: "createMap", parentId: map.id, name: `Place ${n}`, mapKind: n % 2 === 0 ? "site" : "room" };
  }
  if (kind === 1) {
    return {
      kind: "createMap",
      parentId: map.id,
      name: `Grid ${n}`,
      mapKind: "battlemap",
      grid: { cols: 2 + (roll % 3), rows: 2, squareFt: 5, blocked: [] },
    };
  }
  if (kind === 2) {
    return {
      kind: "spawnEntity",
      from: { freeform: { name: `E${n}`, kind: n % 2 === 0 ? "pc" : "creature" } },
      at: { kind: "map", mapId: map.id },
    };
  }
  if (kind === 3 && entities.length > 0) {
    const entity = entities[roll % entities.length];
    const dest = maps[(roll + 3) % maps.length];
    if (!entity || !dest) {
      return { kind: "narrate", text: "nowhere" };
    }
    if (dest.grid && roll % 2 === 0) {
      return { kind: "moveEntity", id: entity.id, to: { kind: "map", mapId: dest.id, at: { x: 0, y: 0 } } };
    }
    return { kind: "moveEntity", id: entity.id, to: { kind: "map", mapId: dest.id } };
  }
  if (kind === 4 && entities.length > 1) {
    const entity = entities[roll % entities.length];
    const carrier = entities[(roll + 1) % entities.length];
    if (!entity || !carrier) {
      return { kind: "say", speaker: "gm", text: "no" };
    }
    return { kind: "moveEntity", id: entity.id, to: { kind: "carried", by: carrier.id } };
  }
  if (kind === 5 && maps.length > 1) {
    const child = maps[1 + (roll % (maps.length - 1))];
    const parent = maps[roll % maps.length];
    if (!child || !parent) {
      return { kind: "say", speaker: "gm", text: "map" };
    }
    return { kind: "moveMap", mapId: child.id, newParent: parent.id };
  }
  if (kind === 6 && entities.length > 0) {
    const entity = entities[roll % entities.length];
    if (!entity || (entity.kind !== "pc" && entity.kind !== "creature" && entity.kind !== "npc")) {
      return { kind: "say", speaker: "gm", text: `note ${n}` };
    }
    const hp = roll % 11 === 0 ? -1 : roll % 5;
    return {
      kind: "override",
      inner: { kind: "setField", id: entity.id, path: "fields.hp.current", value: hp },
    };
  }
  return { kind: "say", speaker: "gm", text: roll % 4 === 0 ? `marked 12 hp at ${n}` : `line ${n}` };
}

describe("rebuild property", () => {
  test("random command sequences keep rebuild equal to the live projection and the map tree acyclic", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 24 }), (rolls) => {
        const dir = mkdtempSync(join(tmpdir(), "gm-prop-"));
        const store = CampaignStore.create(dir, "camp", "Prop", { snapshotEvery: 3 });
        try {
          rolls.forEach((roll, index) => {
            const command = step(store.getState(), roll, index + 1);
            const result = store.apply(env(command, `c${index}`));
            expect(result.ok === true || result.ok === false).toBe(true);
            expect(hasCycle(store.getState())).toBe(false);
            expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
            expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
          });
        } finally {
          store.close();
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { numRuns: 12 },
    );
  });
});
