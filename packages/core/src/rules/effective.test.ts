import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { execute } from "../execute.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, ModifierType } from "../types.ts";

import { effective } from "./effective.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function fighter(): Entity {
  return {
    id: "ent_f",
    name: "fighter",
    kind: "pc",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "player", playerId: "local" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: 18,
      hp: { current: 20, temp: 0, max: 20 },
      perception: 7,
      saves: { fortitude: 9, reflex: 5, will: 4 },
      speed: 25,
      skills: { athletics: 9 },
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [{ id: "longsword", name: "Longsword", kind: "melee", attackBonus: 9, damage: [], traits: [] }],
      effects: [],
    },
  };
}

describe("effective", () => {
  test("frightened 2 shows −2 on every check and DC with reason frightened 2", () => {
    const state = initialWorldState("camp", "Test");
    const entity = fighter();
    if (entity.kind !== "pc") {
      throw new Error("expected pc");
    }
    entity.fields.attributes = { frightened: 2 };
    entity.fields.effects = [
      {
        id: "eff_f",
        slug: "frightened",
        kind: "other",
        value: 2,
        duration: { kind: "unlimited" },
        hooks: [
          { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: { attr: "frightened", neg: true } } },
          { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-dcs", value: { attr: "frightened", neg: true } } },
        ],
      },
    ];
    state.entities["ent_f"] = entity;
    for (const stat of ["perception", "fortitude", "reflex", "will", "skill:athletics", "attack:longsword"] as const) {
      const check = effective(state, "ent_f", stat);
      expect(check.applied.some((mod) => mod.value === -2 && mod.from === "frightened 2")).toBe(true);
      const dc = effective(state, "ent_f", `dc:${stat === "attack:longsword" ? "perception" : stat}`);
      if (stat !== "attack:longsword") {
        expect(dc.applied.some((mod) => mod.value === -2 && mod.from === "frightened 2")).toBe(true);
      }
    }
    const ac = effective(state, "ent_f", "ac");
    expect(ac.applied.some((mod) => mod.from === "frightened 2")).toBe(true);
  });

  test("adding then removing an effect restores effective exactly", () => {
    let state = initialWorldState("camp", "Test");
    state.entities["ent_f"] = fighter();
    const before = effective(state, "ent_f", "perception");
    state = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_f",
            effect: {
              slug: "status-drop",
              kind: "other",
              duration: { kind: "unlimited" },
              hooks: [{ kind: "modifier", mod: { slug: "status-drop", type: "status", selector: "all-checks", value: -2 } }],
            },
          },
          "add",
        ),
      ),
    ).state;
    expect(effective(state, "ent_f", "perception").value).toBe(before.value - 2);
    const effectId = state.entities["ent_f"]?.kind === "pc" ? state.entities["ent_f"].fields.effects[0]?.id : undefined;
    state = must(execute(state, env({ kind: "removeEffect", target: "ent_f", effectId }, "rm"))).state;
    expect(effective(state, "ent_f", "perception")).toEqual(before);
  });

  test("stacking keeps the highest bonus and worst penalty per type; untyped penalties stack", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -6, max: 6 }), { minLength: 1, maxLength: 6 }),
        (values) => {
          const state = initialWorldState("camp", "Test");
          const entity = fighter();
          if (entity.kind !== "pc") {
            return true;
          }
          const type: ModifierType = "status";
          entity.fields.effects = values.map((value, index) => ({
            id: `eff_${index}`,
            slug: `mod-${index}`,
            kind: "other" as const,
            duration: { kind: "unlimited" as const },
            hooks: [{ kind: "modifier" as const, mod: { slug: `mod-${index}`, type, selector: "perception" as const, value } }],
          }));
          state.entities["ent_f"] = entity;
          const result = effective(state, "ent_f", "perception");
          const bonuses = values.filter((value) => value > 0);
          const penalties = values.filter((value) => value < 0);
          const expected =
            7 +
            (bonuses.length ? Math.max(...bonuses) : 0) +
            (penalties.length ? Math.min(...penalties) : 0);
          expect(result.value).toBe(expected);
          return true;
        },
      ),
      { numRuns: 40 },
    );
  });

  test("untyped penalties and bonuses all stack", () => {
    const state = initialWorldState("camp", "Test");
    const entity = fighter();
    if (entity.kind !== "pc") {
      throw new Error("pc");
    }
    entity.fields.effects = [-1, -2, 1, 3].map((value, index) => ({
      id: `eff_u${index}`,
      slug: `u${index}`,
      kind: "other" as const,
      duration: { kind: "unlimited" as const },
      hooks: [{ kind: "modifier" as const, mod: { slug: `u${index}`, type: "untyped" as const, selector: "perception" as const, value } }],
    }));
    state.entities["ent_f"] = entity;
    expect(effective(state, "ent_f", "perception").value).toBe(7 - 1 - 2 + 1 + 3);
  });

  test("effective is deterministic", () => {
    const state = initialWorldState("camp", "Test");
    const entity = fighter();
    if (entity.kind !== "pc") {
      throw new Error("pc");
    }
    entity.fields.attributes = { frightened: 2, prone: true };
    entity.fields.effects = [];
    state.entities["ent_f"] = entity;
    expect(effective(state, "ent_f", "ac")).toEqual(effective(state, "ent_f", "ac"));
  });
});
