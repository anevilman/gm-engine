import { describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "./canonical.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { hasEffect } from "./location.ts";
import { applyInverseHistory } from "./patch.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, WorldState } from "./types.ts";

function env(command: unknown, cmdId: string, extra: Partial<CommandEnvelope> = {}): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
    ...extra,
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
      attributes: {},
      perception: 7,
      saves: { fortitude: 9, reflex: 5, will: 4 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [],
      effects: [],
    },
  };
}

function roundTrip(before: WorldState, result: Extract<CommandResult, { ok: true }>): void {
  expect(canonicalJson(fold(before, result.events))).toBe(canonicalJson(result.state));
  const undone = applyInverseHistory(result.state, result.events, before.version);
  expect(canonicalJson(normalizeState(undone))).toBe(canonicalJson(before));
}

describe("M2 commands", () => {
  test("roll produces a dice event, patches rng, and undoes", () => {
    const state = initialWorldState("camp", "Test");
    const result = must(execute(state, env({ kind: "roll", formula: "2d6+3", label: "damage" }, "r1")));
    expect(result.events).toHaveLength(1);
    const event = result.events[0];
    expect(event?.command.type).toBe("roll");
    expect(event?.dice?.[0]?.formula).toBe("2d6+3");
    expect(event?.dice?.[0]?.faces).toHaveLength(2);
    expect(event?.dice?.[0]?.total).toBeGreaterThanOrEqual(5);
    expect(event?.patches.some((patch) => patch.path[0] === "rng")).toBe(true);
    roundTrip(state, result);
  });

  test("rollCheck includes the modifier breakdown and a degree when dc is given", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_f"] = fighter();
    const withFx = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_f",
            effect: {
              slug: "frightened",
              kind: "other",
              value: 2,
              duration: { kind: "unlimited" },
              hooks: [
                { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: -2 } },
                { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-dcs", value: -2 } },
              ],
            },
          },
          "fx",
        ),
      ),
    );
    const result = must(
      execute(withFx.state, env({ kind: "rollCheck", entity: "ent_f", stat: "perception", dc: 15 }, "chk")),
    );
    const roll = result.events[0]?.dice?.[0];
    expect(roll?.modifiers.some((mod) => mod.source === "frightened 2" && mod.value === -2)).toBe(true);
    expect(roll?.dc).toBe(15);
    expect(roll?.degree).toBeDefined();
    expect(result.events[0]?.command.payload).toMatchObject({ kind: "checkRolled", by: "ent_f", stat: "perception" });
    roundTrip(withFx.state, result);
  });

  test("addEffect fills catalog hooks; valued conditions keep the higher value", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_f"] = fighter();
    const first = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_f",
            effect: {
              slug: "frightened",
              kind: "other",
              value: 1,
              duration: { kind: "unlimited" },
              hooks: [{ kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: "-$value" } }],
            },
          },
          "a1",
        ),
      ),
    );
    expect(hasEffect(first.state.entities["ent_f"]!, "frightened")).toBe(true);
    const second = must(
      execute(
        first.state,
        env(
          {
            kind: "addEffect",
            target: "ent_f",
            effect: {
              slug: "frightened",
              kind: "other",
              value: 2,
              duration: { kind: "unlimited" },
              hooks: [{ kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: "-$value" } }],
            },
          },
          "a2",
        ),
      ),
    );
    const effects = second.state.entities["ent_f"]?.kind === "pc" ? second.state.entities["ent_f"].fields.effects : [];
    expect(effects.filter((effect) => effect.slug === "frightened")).toHaveLength(1);
    expect(effects[0]?.value).toBe(2);
    expect(second.events.some((event) => event.command.type === "effectChanged")).toBe(true);
    roundTrip(state, first);
    roundTrip(first.state, second);
  });

  test("removeEffect unknown id is unknownRef; known id undoes", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_f"] = fighter();
    const added = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_f",
            effect: {
              slug: "prone",
              kind: "other",
              duration: { kind: "unlimited" },
              hooks: [{ kind: "modifier", mod: { slug: "prone", type: "circumstance", selector: "attack-roll", value: -2 } }],
            },
          },
          "pr",
        ),
      ),
    );
    const id = added.state.entities["ent_f"]?.kind === "pc" ? added.state.entities["ent_f"].fields.effects[0]?.id : "";
    const missing = execute(added.state, env({ kind: "removeEffect", target: "ent_f", effectId: "nope" }, "no"));
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe("unknownRef");
    }
    const removed = must(execute(added.state, env({ kind: "removeEffect", target: "ent_f", effectId: id }, "rm")));
    expect(hasEffect(removed.state.entities["ent_f"]!, "prone")).toBe(false);
    roundTrip(added.state, removed);
  });

  test("template effect spec is rejected until M4", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_f"] = fighter();
    const result = execute(
      state,
      env({ kind: "addEffect", target: "ent_f", effect: { templateId: "raise-a-shield" } }, "tpl"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("M4");
    }
  });

  test("AI roll defaults to gm visibility", () => {
    const result = must(
      execute(initialWorldState("camp", "Test"), {
        cmdId: "air",
        source: "ai",
        actor: { kind: "ai", agent: "director" },
        visibility: "all",
        command: { kind: "roll", formula: "1d20" },
      }),
    );
    expect(result.events[0]?.command.visibility).toBe("gm");
    expect(result.events[0]?.perceivers).toEqual([]);
  });
});
