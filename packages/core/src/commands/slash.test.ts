import { describe, expect, test } from "bun:test";
import { initialWorldState } from "../state.ts";
import type { Entity } from "../types.ts";
import { parseSlash } from "./slash.ts";

function withFighter() {
  const state = initialWorldState("camp", "Test");
  const fighter: Entity = {
    id: "ent_f",
    name: "Fighter",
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
      saves: { fortitude: 4, reflex: 4, will: 4 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [],
      effects: [{ id: "eff_old", slug: "frightened", kind: "condition", value: 1, duration: { kind: "unlimited" }, hooks: [] }],
    },
  };
  state.entities["ent_f"] = fighter;
  return state;
}

describe("parseSlash", () => {
  test("parses roll, check, effect, uneffect, kill, pin, unpin", () => {
    const state = withFighter();
    expect(parseSlash(state, "/roll 2d6+3")).toEqual({
      ok: true,
      command: { kind: "roll", formula: "2d6+3" },
    });
    expect(parseSlash(state, "/check fighter perception dc 15")).toEqual({
      ok: true,
      command: { kind: "rollCheck", entity: "ent_f", stat: "perception", dc: 15 },
    });
    expect(parseSlash(state, "/check ent_f fortitude")).toEqual({
      ok: true,
      command: { kind: "rollCheck", entity: "ent_f", stat: "fortitude" },
    });
    expect(parseSlash(state, "/effect fighter frightened 2")).toEqual({
      ok: true,
      command: { kind: "addEffect", target: "ent_f", effect: { slug: "frightened", value: 2 } },
    });
    expect(parseSlash(state, "/uneffect fighter frightened")).toEqual({
      ok: true,
      command: { kind: "removeEffect", target: "ent_f", effectId: "eff_old" },
    });
    expect(parseSlash(state, "/kill fighter")).toEqual({
      ok: true,
      command: { kind: "killEntity", id: "ent_f" },
    });
    expect(parseSlash(state, "/pin fighter fields.hp")).toEqual({
      ok: true,
      command: { kind: "pin", id: "ent_f", path: "fields.hp" },
    });
    expect(parseSlash(state, "/unpin fighter fields.hp")).toEqual({
      ok: true,
      command: { kind: "unpin", id: "ent_f", path: "fields.hp" },
    });
  });

  test("rejects unknown verbs and unknown entities", () => {
    const state = withFighter();
    expect(parseSlash(state, "/dance")).toMatchObject({ ok: false });
    expect(parseSlash(state, "/kill nobody")).toMatchObject({ ok: false });
    expect(parseSlash(state, "roll 1d20")).toMatchObject({ ok: false });
  });
});
