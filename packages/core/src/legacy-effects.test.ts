import { describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "./canonical.ts";
import { fold } from "./fold.ts";
import { hasEffect } from "./location.ts";
import { applyInverseHistory } from "./patch.ts";
import { initialWorldState } from "./state.ts";
import type { GameEvent, WorldState } from "./types.ts";

function event(seq: number, patches: GameEvent["patches"], inverse: GameEvent["inversePatches"]): GameEvent {
  return {
    seq,
    campaignId: "camp",
    ts: "",
    source: "player",
    actor: { kind: "player", playerId: "local" },
    authority: "player",
    command: { cmdId: `c${seq}`, type: "spawnEntity", payload: {}, visibility: "all" },
    patches,
    inversePatches: inverse,
    dice: null,
    perceivers: [],
  };
}

describe("legacy conditions", () => {
  test("a log that writes fields.conditions rebuilds into effects and still undoes", () => {
    const initial = initialWorldState("camp", "Test");
    const entity = {
      id: "ent_old",
      name: "Old Wolf",
      kind: "creature" as const,
      location: { kind: "map" as const, mapId: "world" },
      notes: { public: "", gm: "" },
      controller: { kind: "gm" as const },
      pins: [] as string[],
      fields: {
        level: 1,
        size: "med" as const,
        traits: [] as string[],
        ac: 16,
        hp: { current: 0, temp: 0, max: 8 },
        perception: 2,
        saves: { fortitude: 2, reflex: 2, will: 2 },
        speed: 25,
        skills: {},
        immunities: [] as string[],
        resistances: [] as { type: string; value: number }[],
        weaknesses: [] as { type: string; value: number }[],
        strikes: [] as [],
        conditions: [{ slug: "dead" as const }, { slug: "frightened" as const, value: 2 }],
      },
    };
    const spawn: GameEvent = event(
      1,
      [{ op: "set", path: ["entities", "ent_old"], value: entity }],
      [{ op: "delete", path: ["entities", "ent_old"] }],
    );
    const live = fold(initial, [spawn]);
    const wolf = live.entities["ent_old"];
    expect(wolf).toBeDefined();
    expect(hasEffect(wolf!, "dead")).toBe(true);
    expect(hasEffect(wolf!, "frightened")).toBe(true);
    expect(wolf && wolf.kind !== "item" && wolf.kind !== "feature" && wolf.kind !== "activity" && "conditions" in wolf.fields).toBe(false);
    const dead = wolf && wolf.kind !== "item" && wolf.kind !== "feature" && wolf.kind !== "activity" ? wolf.fields.effects.find((e) => e.slug === "dead") : undefined;
    expect(dead?.id).toBe("eff_legacy_dead");
    expect(dead?.hooks).toEqual([]);
    const frightened = wolf && wolf.kind !== "item" && wolf.kind !== "feature" && wolf.kind !== "activity" ? wolf.fields.effects.find((e) => e.slug === "frightened") : undefined;
    expect(frightened?.hooks.length).toBeGreaterThan(0);
    const undone = normalizeState(applyInverseHistory(live, [spawn], 0));
    expect(canonicalJson(undone)).toBe(canonicalJson(initial));
    const rebuilt = fold(initial, [spawn]);
    expect(canonicalJson(rebuilt)).toBe(canonicalJson(live));
  });

  test("normalizeState converts leftover conditions on a live projection", () => {
    const state = initialWorldState("camp", "Test") as WorldState & {
      entities: Record<string, { fields: { conditions?: unknown; effects?: unknown } }>;
    };
    const raw = {
      id: "ent_x",
      name: "X",
      kind: "pc",
      location: { kind: "map", mapId: "world" },
      notes: { public: "", gm: "" },
      controller: { kind: "gm" },
      pins: [],
      fields: {
        level: 1,
        size: "med",
        traits: [],
        ac: 10,
        hp: { current: 1, temp: 0, max: 1 },
        perception: 0,
        saves: { fortitude: 0, reflex: 0, will: 0 },
        speed: 25,
        skills: {},
        immunities: [],
        resistances: [],
        weaknesses: [],
        strikes: [],
        conditions: [{ slug: "prone" }],
      },
    };
    const normalized = normalizeState({ ...state, entities: { ent_x: raw as never } });
    expect(hasEffect(normalized.entities["ent_x"]!, "prone")).toBe(true);
  });
});
