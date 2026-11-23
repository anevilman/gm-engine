import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { ignoreResistanceEffect } from "../__fixtures__/feats/ignore-resistance.ts";
import { overcomeImmunityEffect } from "../__fixtures__/feats/overcome-immunity.ts";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { legalCommands } from "../legal.ts";
import { isCreature } from "../location.ts";
import { initialWorldState } from "../state.ts";
import { createEngineTrace } from "../trace.ts";
import { WORLD_MAP_ID, type Command, type CommandEnvelope, type CommandResult, type CreatureFields, type EffectInstance, type Entity, type Hook, type WorldState } from "../types.ts";
import { coreWorldEffects } from "./core/index.ts";
import { findSeed } from "./scripted-seed.ts";
import { seedRng } from "./rng.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function cf(entity: Entity | undefined): CreatureFields {
  if (!entity || !isCreature(entity)) {
    throw new Error("expected creature");
  }
  return entity.fields;
}

function iwr(hooks: Hook[]): EffectInstance {
  return { id: "eff_iwr", slug: "iwr", kind: "other", duration: { kind: "unlimited" }, hooks };
}

function creature(id: string, extra: Partial<CreatureFields> = {}): Entity {
  return {
    id,
    name: id,
    kind: "creature",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: extra.ac ?? 16,
      hp: extra.hp ?? { current: 40, temp: 0, max: 40 },
      perception: 0,
      saves: { fortitude: 0, reflex: 0, will: 0 },
      speed: 25,
      skills: {},
      strikes: extra.strikes ?? [],
      effects: extra.effects ?? [],
      attributes: {},
    },
  };
}

function damage(state: WorldState, target: string, amount: number, type: string, cmdId: string) {
  return must(execute(state, env({ kind: "damage", target, amount, type }, cmdId)));
}

function eventsOf(result: Extract<CommandResult, { ok: true }>, type: string): Record<string, unknown>[] {
  return result.events
    .filter((event) => event.command.type === type)
    .map((event) => event.command.payload as Record<string, unknown>);
}

describe("resolve-damage", () => {
  test("a skeleton's slashing resistance hook reduces 5 to 0 and names that hook", () => {
    const spawned = must(
      execute(
        initialWorldState("camp", "Iwr"),
        env(
          {
            kind: "spawnEntity",
            from: { templateId: "skeleton-guard" },
            at: { kind: "map", mapId: "world" },
            name: "Skeleton",
          },
          "sk",
        ),
      ),
    );
    const id = "ent_sk";
    const effect = cf(spawned.state.entities[id]).effects.find((row) => row.id === "eff_iwr");
    const index = effect?.hooks.findIndex((hook) => hook.kind === "iwr" && hook.iwr === "resistance" && hook.type === "slashing") ?? -1;
    expect(index).toBeGreaterThanOrEqual(0);
    const result = damage(spawned.state, id, 5, "slashing", "d");
    expect(canonicalJson(fold(spawned.state, result.events))).toBe(canonicalJson(result.state));
    expect(cf(result.state.entities[id]).hp.current).toBe(4);
    expect(eventsOf(result, "damageDealt")[0]).toMatchObject({ raw: 5, afterIwr: 0, amount: 0, type: "slashing" });
    const applied = eventsOf(result, "resistanceApplied");
    expect(applied).toEqual([
      {
        kind: "resistanceApplied",
        target: id,
        type: "slashing",
        value: 5,
        delta: -5,
        source: id,
        hookId: `eff_iwr:${index}`,
      },
    ]);
    const collector = createEngineTrace();
    const traced = must(execute(spawned.state, env({ kind: "damage", target: id, amount: 5, type: "slashing" }, "tr"), { trace: collector.trace }));
    expect(traced.ok).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "hook" && entry.matched && entry.hook === "before" && entry.source === "damage" && entry.step === "applyDamage")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "before" && entry.op === "replaceStep" && entry.outcome === "startActivity")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "activity" && entry.phase === "start" && entry.activity === "resolve-damage")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "step" && entry.step === "applyImmunity")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "step" && entry.step === "applyWeakness")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "step" && entry.step === "applyResistance")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "event" && entry.type === "resistanceApplied")).toBe(true);
  });

  test("only the highest weakness and the highest resistance apply", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwr([
          { kind: "iwr", iwr: "weakness", type: "fire", value: 2, reach: "self" },
          { kind: "iwr", iwr: "weakness", type: "all", value: 5, reach: "self" },
          { kind: "iwr", iwr: "resistance", type: "fire", value: 5, reach: "self" },
          { kind: "iwr", iwr: "resistance", type: "all-damage", value: 3, reach: "self" },
        ]),
      ],
    });
    const result = damage(state, "ent_t", 10, "fire", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(30);
    expect(eventsOf(result, "weaknessApplied")[0]).toMatchObject({ value: 5, delta: 5, hookId: "eff_iwr:1" });
    expect(eventsOf(result, "resistanceApplied")[0]).toMatchObject({ value: 5, delta: -5, hookId: "eff_iwr:2" });
    const dealt = eventsOf(result, "damageDealt")[0];
    expect(dealt).toMatchObject({ raw: 10, amount: 10, afterIwr: 10 });
  });

  test("physical, all, and exceptions select the matching entry", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwr([
          { kind: "iwr", iwr: "resistance", type: "physical", value: 4, exceptions: ["slashing"], reach: "self" },
          { kind: "iwr", iwr: "resistance", type: "all", value: 1, reach: "self" },
        ]),
      ],
    });
    const slash = damage(state, "ent_t", 6, "slashing", "s");
    expect(eventsOf(slash, "resistanceApplied")[0]).toMatchObject({ value: 1, delta: -1, hookId: "eff_iwr:1" });
    expect(cf(slash.state.entities["ent_t"]).hp.current).toBe(35);
    const pierce = damage(state, "ent_t", 6, "piercing", "p");
    expect(eventsOf(pierce, "resistanceApplied")[0]).toMatchObject({ value: 4, delta: -4, hookId: "eff_iwr:0" });
  });

  test("immunity negates the instance and skips weakness, resistance, and HP loss", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwr([
          { kind: "iwr", iwr: "immunity", type: "fire", reach: "self" },
          { kind: "iwr", iwr: "weakness", type: "fire", value: 10, reach: "self" },
          { kind: "iwr", iwr: "resistance", type: "fire", value: 1, reach: "self" },
        ]),
      ],
    });
    const result = damage(state, "ent_t", 8, "fire", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(40);
    expect(eventsOf(result, "immunityChecked")[0]).toMatchObject({ value: 1, delta: -8, source: "ent_t", hookId: "eff_iwr:0" });
    expect(eventsOf(result, "weaknessApplied")).toEqual([]);
    expect(eventsOf(result, "resistanceApplied")).toEqual([]);
    expect(eventsOf(result, "damageDealt")).toEqual([]);
  });

  test("weakness adds damage", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [iwr([{ kind: "iwr", iwr: "weakness", type: "bludgeoning", value: 2, reach: "self" }])],
    });
    const result = damage(state, "ent_t", 3, "bludgeoning", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(35);
    expect(eventsOf(result, "weaknessApplied")[0]).toMatchObject({ value: 2, delta: 2 });
    expect(eventsOf(result, "damageDealt")[0]).toMatchObject({ raw: 3, amount: 5 });
  });

  test("a slashing and fire Strike runs the chain once per instance", () => {
    const seed = findSeed([
      { sides: 20, face: 10 },
      { sides: 6, face: 3 },
    ]);
    const state = initialWorldState("camp", "Iwr");
    state.rng = seedRng(seed);
    state.entities["ent_a"] = creature("ent_a", {
      strikes: [
        {
          id: "brand",
          name: "Brand",
          kind: "melee",
          attackBonus: 7,
          damage: [
            { dice: "1d6", type: "slashing" },
            { dice: "5", type: "fire" },
          ],
          traits: [],
        },
      ],
    });
    state.entities["ent_t"] = creature("ent_t", {
      ac: 16,
      effects: [iwr([{ kind: "iwr", iwr: "immunity", type: "fire", reach: "self" }])],
    });
    const result = must(
      execute(
        state,
        env(
          { kind: "startActivity", activity: "strike", actor: "ent_a", targets: ["ent_t"], params: { weapon: "brand" } },
          "hit",
        ),
      ),
    );
    expect(eventsOf(result, "immunityChecked").map((row) => row["type"])).toEqual(["slashing", "fire"]);
    expect(eventsOf(result, "weaknessApplied").map((row) => row["type"])).toEqual(["slashing"]);
    expect(eventsOf(result, "resistanceApplied").map((row) => row["type"])).toEqual(["slashing"]);
    expect(eventsOf(result, "damageDealt")).toEqual([
      expect.objectContaining({ type: "slashing", raw: 3, amount: 3 }),
    ]);
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(37);
    expect(canonicalJson(fold(state, result.events))).toBe(canonicalJson(result.state));
  });

  test("ignore-resistance lowers the chosen resistance before HP loss", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwr([{ kind: "iwr", iwr: "resistance", type: "slashing", value: 8, reach: "self" }]),
        ignoreResistanceEffect(),
      ],
    });
    const result = damage(state, "ent_t", 10, "slashing", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(33);
    expect(eventsOf(result, "resistanceApplied")[0]).toMatchObject({
      value: 3,
      delta: -3,
      source: "ent_t",
      hookId: "eff_iwr:0",
      modifiedBy: [{ source: "ent_t", hookId: "eff_ignore_resistance:0", by: 5 }],
    });
  });

  test("overcome-immunity lets the instance through", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [iwr([{ kind: "iwr", iwr: "immunity", type: "poison", reach: "self" }]), overcomeImmunityEffect()],
    });
    const result = damage(state, "ent_t", 8, "poison", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(32);
    expect(eventsOf(result, "immunityChecked")[0]).toMatchObject({
      value: 0,
      delta: 0,
      modifiedBy: [{ source: "ent_t", hookId: "eff_overcome_immunity:0", by: 1 }],
    });
    expect(eventsOf(result, "damageDealt")[0]).toMatchObject({ raw: 8, amount: 8, type: "poison" });
  });

  test("reduceDamage runs after resistance and before HP loss", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwr([{ kind: "iwr", iwr: "resistance", type: "slashing", value: 5, reach: "self" }]),
        {
          id: "eff_pad",
          slug: "pad",
          kind: "other",
          duration: { kind: "unlimited" },
          hooks: [{ kind: "before", on: "applyDamage", reach: "self", op: { op: "reduceDamage", by: 2 } }],
        },
      ],
    });
    const result = damage(state, "ent_t", 10, "slashing", "d");
    const resistanceSeq = result.events.find((event) => event.command.type === "resistanceApplied")?.seq ?? 0;
    const dealt = result.events.find((event) => event.command.type === "damageDealt");
    expect(resistanceSeq).toBeLessThan(dealt?.seq ?? 0);
    expect(dealt?.command.payload).toMatchObject({ raw: 10, afterIwr: 3, amount: 3 });
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(37);
  });

  test("resolve-damage is not a legal command, and a listed Strike is accepted", () => {
    const state = initialWorldState("camp", "Iwr");
    state.rng = seedRng(findSeed([{ sides: 20, face: 12 }, { sides: 8, face: 1 }]));
    state.entities["ent_a"] = creature("ent_a", {
      strikes: [
        {
          id: "longsword",
          name: "Longsword",
          kind: "melee",
          attackBonus: 7,
          damage: [{ dice: "1d8", type: "slashing" }],
          traits: [],
        },
      ],
    });
    state.entities["ent_t"] = creature("ent_t", { ac: 10 });
    const offered = legalCommands(state, "ent_a");
    expect(offered.some((command) => command.activity === "resolve-damage")).toBe(false);
    const strike = offered.find((command) => command.activity === "strike");
    const targets = strike?.targetSets.find((set) => set[0] === "ent_t");
    expect(targets).toEqual(["ent_t"]);
    const played = execute(
      state,
      env(
        {
          kind: "startActivity",
          activity: "strike",
          actor: "ent_a",
          targets: targets ?? [],
          params: strike?.params?.[0],
        },
        "play",
      ),
    );
    expect(played.ok).toBe(true);
  });

  test("routing is the damage core rule hook, and clearing that hook skips resolve-damage", () => {
    const runner = readFileSync(join(import.meta.dir, "runner.ts"), "utf8");
    expect(runner.includes("routeOutgoingDamage")).toBe(false);
    expect(runner.includes("damage.rules")).toBe(false);
    expect(runner.includes("resolve-damage")).toBe(false);
    const damageEffect = coreWorldEffects().find((effect) => effect.slug === "damage");
    expect(damageEffect?.hooks[0]).toMatchObject({ kind: "before", on: "applyDamage", op: { op: "replaceStep" } });
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t");
    const world = state.maps[WORLD_MAP_ID];
    if (!world) {
      throw new Error("missing world");
    }
    world.effects = world.effects.map((effect) => (effect.slug === "damage" ? { ...effect, hooks: [] } : effect));
    const result = damage(state, "ent_t", 6, "fire", "d");
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(34);
    expect(eventsOf(result, "immunityChecked")).toEqual([]);
    expect(eventsOf(result, "damageDealt")[0]).toMatchObject({ amount: 6, type: "fire" });
    expect(
      result.events.some((event) => {
        const payload = event.command.payload as { activity?: string };
        return event.command.type === "activityStarted" && payload.activity === "resolve-damage";
      }),
    ).toBe(false);
  });

  test("replaceStep on heal is a second use and the damage hook then routes that damage", () => {
    const state = initialWorldState("camp", "Iwr");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        {
          id: "eff_swap",
          slug: "swap",
          kind: "other",
          duration: { kind: "unlimited" },
          hooks: [
            {
              kind: "before",
              on: "heal",
              reach: "self",
              op: {
                op: "replaceStep",
                step: {
                  kind: "applyDamage",
                  params: { target: { param: "target" }, amount: { param: "amount" }, type: "fire" },
                },
              },
            },
          ],
        },
      ],
    });
    const result = must(execute(state, env({ kind: "heal", target: "ent_t", amount: 4 }, "h")));
    expect(cf(result.state.entities["ent_t"]).hp.current).toBe(36);
    expect(eventsOf(result, "immunityChecked")).toHaveLength(1);
    expect(eventsOf(result, "damageDealt")[0]).toMatchObject({ amount: 4, type: "fire", raw: 4 });
  });
});
