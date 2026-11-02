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
    expect(parseSlash(state, "/cast fighter venom-bolt fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "test-venom-bolt", actor: "ent_f", targets: ["ent_f"] },
    });
    expect(parseSlash(state, "/raise fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "raise-a-shield", actor: "ent_f", targets: [] },
    });
    expect(parseSlash(state, "/activity strike fighter fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_f"] },
    });
    expect(parseSlash(state, "/damage fighter 8 slashing")).toEqual({
      ok: true,
      command: { kind: "damage", target: "ent_f", type: "slashing", amount: 8 },
    });
    expect(parseSlash(state, "/damage fighter 2d6 poison nonlethal")).toEqual({
      ok: true,
      command: { kind: "damage", target: "ent_f", type: "poison", formula: "2d6", nonlethal: true },
    });
    expect(parseSlash(state, "/turnstart fighter")).toEqual({
      ok: true,
      command: { kind: "startTurn", actor: "ent_f" },
    });
    expect(parseSlash(state, "/turnend fighter")).toEqual({
      ok: true,
      command: { kind: "endTurn", actor: "ent_f" },
    });
    expect(parseSlash(state, "/cancel")).toEqual({
      ok: true,
      command: { kind: "cancelAction", rootSeq: 0 },
    });
    expect(parseSlash(state, "/accept")).toEqual({
      ok: true,
      command: { kind: "resolveDecision", rootSeq: 0, decisionId: "none", answer: { optionId: "use" } },
    });
    expect(parseSlash(state, "/decline")).toEqual({
      ok: true,
      command: { kind: "resolveDecision", rootSeq: 0, decisionId: "none", answer: { optionId: "decline" } },
    });
    expect(parseSlash(state, "/decide use")).toEqual({
      ok: true,
      command: { kind: "resolveDecision", rootSeq: 0, decisionId: "none", answer: { optionId: "use" } },
    });
    expect(parseSlash(state, `/answer [{"kind":"heal","params":{"target":"ent_f","amount":1}}]`)).toEqual({
      ok: true,
      command: {
        kind: "resolveDecision",
        rootSeq: 0,
        decisionId: "none",
        answer: { steps: [{ kind: "heal", params: { target: "ent_f", amount: 1 } }] },
      },
    });
  });

  test("rejects unknown verbs and unknown entities", () => {
    const state = withFighter();
    expect(parseSlash(state, "/dance")).toMatchObject({ ok: false });
    expect(parseSlash(state, "/kill nobody")).toMatchObject({ ok: false });
    expect(parseSlash(state, "roll 1d20")).toMatchObject({ ok: false });
  });
});
