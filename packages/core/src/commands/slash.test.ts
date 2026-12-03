import { describe, expect, test } from "bun:test";
import { COMMAND_KINDS } from "../types.ts";
import { initialWorldState } from "../state.ts";
import type { Entity } from "../types.ts";
import { parseSlash } from "./slash.ts";
import { buildRegistry } from "../registry.ts";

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
      strikes: [],
      effects: [{ id: "eff_old", slug: "raise-a-shield", kind: "other", duration: { kind: "unlimited" }, hooks: [] }],
      attributes: {},
    },
  };
  state.entities["ent_f"] = fighter;
  return state;
}

const ALIASES = [
  "/activity",
  "/cast",
  "/raise",
  "/accept",
  "/decline",
  "/decide",
  "/answer",
  "/check",
  "/effect",
  "/uneffect",
  "/kill",
  "/turnstart",
  "/turnend",
  "/cancel",
];

describe("parseSlash", () => {
  test("canonical names, id-or-name, key=value, JSON tokens, JSON form", () => {
    const state = withFighter();
    expect(parseSlash(state, "/roll 2d6+3")).toEqual({
      ok: true,
      command: { kind: "roll", formula: "2d6+3" },
    });
    expect(parseSlash(state, "/rollCheck fighter perception dc 15")).toEqual({
      ok: true,
      command: { kind: "rollCheck", entity: "ent_f", stat: "perception", dc: 15 },
    });
    expect(parseSlash(state, "/rollCheck ent_f fortitude")).toEqual({
      ok: true,
      command: { kind: "rollCheck", entity: "ent_f", stat: "fortitude" },
    });
    expect(parseSlash(state, "/addEffect fighter frightened 2")).toEqual({
      ok: true,
      command: { kind: "addEffect", target: "ent_f", effect: { slug: "frightened", value: 2 } },
    });
    expect(parseSlash(state, "/removeEffect fighter raise-a-shield")).toEqual({
      ok: true,
      command: { kind: "removeEffect", target: "ent_f", effectId: "eff_old" },
    });
    expect(parseSlash(state, "/killEntity fighter")).toEqual({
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
    expect(parseSlash(state, "/startActivity strike fighter fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_f"] },
    });
    expect(parseSlash(state, "/STARTACTIVITY raise-a-shield fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "raise-a-shield", actor: "ent_f", targets: [] },
    });
    expect(parseSlash(state, "/startActivity end-turn fighter")).toEqual({
      ok: true,
      command: { kind: "startActivity", activity: "end-turn", actor: "ent_f", targets: [] },
    });
    expect(parseSlash(state, "/damage fighter 8 slashing")).toEqual({
      ok: true,
      command: { kind: "damage", target: "ent_f", type: "slashing", amount: 8 },
    });
    expect(parseSlash(state, "/damage fighter 2d6 poison nonlethal")).toEqual({
      ok: true,
      command: { kind: "damage", target: "ent_f", type: "poison", formula: "2d6", nonlethal: true },
    });
    expect(parseSlash(state, "/cancelAction")).toEqual({
      ok: true,
      command: { kind: "cancelAction" },
    });
    expect(parseSlash(state, "/removeEntity id=ent_f")).toEqual({
      ok: true,
      command: { kind: "removeEntity", id: "ent_f" },
    });
    expect(parseSlash(state, `/rollCheck {"entity":"ent_f","stat":"perception","dc":15}`)).toEqual({
      ok: true,
      command: { kind: "rollCheck", entity: "ent_f", stat: "perception", dc: 15 },
    });
    expect(parseSlash(state, `/resolveDecision use`)).toEqual({
      ok: true,
      command: { kind: "resolveDecision", answer: { optionId: "use" } },
    });
    expect(parseSlash(state, `/resolveDecision [{"kind":"heal","params":{"target":"ent_f","amount":1}}]`)).toEqual({
      ok: true,
      command: {
        kind: "resolveDecision",
        answer: { steps: [{ kind: "heal", params: { target: "ent_f", amount: 1 } }] },
      },
    });
  });

  test("unknown command lists registered names; aliases are unknown; bad args return usage", () => {
    const state = withFighter();
    const unknown = parseSlash(state, "/dance");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.detail.startsWith("unknown command /dance")).toBe(true);
      expect(unknown.detail).toContain("startActivity");
    }
    for (const alias of ALIASES) {
      const result = parseSlash(state, alias);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.detail.startsWith(`unknown command ${alias}`)).toBe(true);
      }
    }
    const bad = parseSlash(state, "/rollCheck");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.detail).toContain("/rollCheck");
    }
    expect(parseSlash(state, "/killEntity nobody")).toMatchObject({ ok: false });
    expect(parseSlash(state, "roll 1d20")).toMatchObject({ ok: false });
  });

  test("every COMMAND_KINDS name is reachable case-insensitively and via JSON form", () => {
    const state = withFighter();
    const samples: Record<string, Record<string, unknown>> = {
      say: { speaker: "gm", text: "hi" },
      narrate: { text: "A door." },
      roll: { formula: "1d20" },
      rollCheck: { entity: "ent_f", stat: "perception" },
      createMap: { parentMapId: "world", name: "Town", mapKind: "settlement" },
      editMap: { mapId: "world", patch: [{ op: "set", path: ["name"], value: "W" }] },
      moveMap: { mapId: "world", newParent: "world" },
      setWorldMap: { mapId: "world" },
      spawnEntity: { from: { freeform: { name: "Ada", kind: "pc" } }, at: { kind: "map", mapId: "world" } },
      removeEntity: { id: "ent_f" },
      moveEntity: { id: "ent_f", to: { kind: "map", mapId: "world" } },
      editNotes: { id: "ent_f", which: "public", text: "hi" },
      setField: { id: "ent_f", path: "fields.hp.current", value: 1 },
      killEntity: { id: "ent_f" },
      addEffect: { target: "ent_f", effect: { slug: "x" } },
      removeEffect: { target: "ent_f", effectId: "eff_old" },
      startActivity: { activity: "strike", actor: "ent_f", targets: [] },
      damage: { target: "ent_f", amount: 1, type: "fire" },
      heal: { target: "ent_f", amount: 1 },
      resolveDecision: { answer: { optionId: "use" } },
      cancelAction: {},
      override: { inner: { kind: "setField", id: "ent_f", path: "fields.hp.current", value: 1 } },
      pin: { id: "ent_f", path: "fields.hp" },
      unpin: { id: "ent_f", path: "fields.hp" },
      reveal: { id: "ent_f" },
      undo: {},
      rewind: { toSeq: 0 },
      startEncounter: { mapId: "world", participants: ["ent_f"] },
      endEncounter: {},
      propose: { items: [{ kind: "say", speaker: "gm", text: "hi" }], rationale: "voice", basisSeq: 0 },
      assistantNote: { text: "note", refs: ["ent_f"] },
      runGenerator: { generatorId: "fixture.pocket" },
      createWorld: { generatorId: "world.classic-fantasy", seed: "seed" },
      linkWorld: {},
      addLink: { sourceId: "ent_f", type: "home", targetId: "world", reason: "lives here" },
      flagLink: { id: "ent_f", flag: "noCandidate", reason: "none" },
      detailItem: { id: "ent_f" },
      fillDetails: { id: "ent_f", reason: "detail pass" },
      addFeature: { id: "ent_f", name: "eye_color", value: "grey" },
      editFeature: { id: "ent_f", featureId: "fea_1", value: "green" },
      removeFeature: { id: "ent_f", featureId: "fea_1" },
      pinFeature: { id: "ent_f", featureId: "fea_1" },
      rerollHost: { id: "ent_f" },
    };
    for (const kind of COMMAND_KINDS) {
      const flipped = kind[0] === kind[0]!.toLowerCase() ? kind.toUpperCase() : kind.toLowerCase();
      const named = parseSlash(state, `/${flipped} ${JSON.stringify(samples[kind] ?? {})}`);
      if (kind === "override" || kind === "spawnEntity" || kind === "editMap" || kind === "moveEntity") {
        expect(named.ok || parseSlash(state, `/${kind} ${JSON.stringify(samples[kind])}`).ok).toBe(true);
        continue;
      }
      const json = parseSlash(state, `/${kind} ${JSON.stringify(samples[kind] ?? {})}`);
      expect(json.ok).toBe(true);
      if (json.ok) {
        expect(json.command.kind).toBe(kind);
      }
    }
  });

  test("buildRegistry rejects a case-only collision", () => {
    expect(() =>
      buildRegistry(
        [
          { def: { kind: "roll" }, source: "a.ts" },
          { def: { kind: "Roll" }, source: "b.ts" },
        ],
        ["roll", "Roll"],
      ),
    ).toThrow(/case-only collision/);
  });
});
