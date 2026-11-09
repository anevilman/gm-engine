import { describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { applyInverseHistory } from "../patch.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, EffectInstance, Entity, MapNode, WorldState } from "../types.ts";
import { effective } from "./effective.ts";
import { seedRng } from "./rng.ts";
import { matchingHooks } from "./hooks.ts";
import { collectHooks, MAX_CARRY_DEPTH, scopeWalk } from "./scope.ts";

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

function notes(): MapNode["notes"] {
  return { public: "", gm: "" };
}

function creature(id: string, name: string, mapId: string): Entity {
  return {
    id,
    name,
    kind: "creature",
    location: { kind: "map", mapId },
    notes: notes(),
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: 16,
      hp: { current: 40, temp: 0, max: 40 },
      perception: 2,
      saves: { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [],
      effects: [],
      attributes: {},
    },
  };
}

function item(id: string, name: string, by: string, effects: EffectInstance[] = []): Entity {
  return {
    id,
    name,
    kind: "item",
    location: { kind: "carried", by },
    notes: notes(),
    controller: { kind: "gm" },
    pins: [],
    fields: { quantity: 1, effects },
  };
}

function mod(id: string, slug: string, selector: string, value: number, reach?: "self" | "carrier" | "map" | "aura", type: "status" | "circumstance" | "item" = "status"): EffectInstance {
  const hook: EffectInstance["hooks"][number] = {
    kind: "modifier",
    mod: { slug, type, selector: selector as "ac", value },
  };
  if (reach) {
    hook.reach = reach;
  }
  return { id, slug, kind: "other", duration: { kind: "unlimited" }, hooks: [hook] };
}

function scene(): WorldState {
  const state = initialWorldState("camp", "Scope");
  state.rng = seedRng("scope");
  const room = (id: string, name: string, parentId: string): MapNode => ({
    id,
    parentId,
    name,
    kind: "room",
    notes: notes(),
    effects: [],
  });
  state.maps["map_a"] = room("map_a", "Hall", "world");
  state.maps["map_b"] = room("map_b", "Yard", "world");
  state.maps["map_c"] = room("map_c", "Cell", "map_a");
  state.maps["world"] = {
    ...state.maps["world"]!,
    effects: [mod("eff_world", "world-blessing", "reflex", 1, "map")],
  };
  state.maps["map_a"]!.effects = [mod("eff_hall", "blessed", "fortitude", 1, "map")];
  state.entities["ent_a"] = creature("ent_a", "Ada", "map_a");
  state.entities["ent_d"] = creature("ent_d", "Bystander", "map_a");
  state.entities["ent_sib"] = creature("ent_sib", "Sibling", "map_b");
  state.entities["ent_child"] = creature("ent_child", "Child", "map_c");
  const ring = mod("eff_ring", "ring-ward", "ac", 1, "carrier", "item");
  state.entities["ent_pack"] = item("ent_pack", "Pack", "ent_a");
  state.entities["ent_ring"] = item("ent_ring", "Ring", "ent_pack", [ring]);
  state.entities["ent_sword"] = item("ent_sword", "Sword", "ent_a", [
    {
      id: "eff_sword",
      slug: "warding",
      kind: "item",
      duration: { kind: "unlimited" },
      hooks: [{ kind: "before", on: "applyDamage", reach: "carrier", op: { op: "reduceDamage", by: 3 } }],
    },
  ]);
  const bystander = state.entities["ent_d"];
  if (bystander && bystander.kind === "creature") {
    bystander.fields.effects = [
      mod("eff_self", "self-only", "ac", 5, undefined, "circumstance"),
      mod("eff_aura", "courage", "will", 1, "aura"),
    ];
  }
  return normalizeState(state);
}

describe("hook scope", () => {
  test("walk order, reach, depth, and dedupe", () => {
    const state = scene();
    expect(scopeWalk(state, "ent_a").map((bearer) => `${bearer.via}:${bearer.id}${bearer.depth ? "@" + bearer.depth : ""}`)).toEqual([
      "self:ent_a",
      "carried:ent_pack@1",
      "carried:ent_sword@1",
      "carried:ent_ring@2",
      "mapEntity:ent_d",
      "map:map_a",
      "ancestor:world",
    ]);

    const ac = effective(state, "ent_a", "ac");
    const ring = ac.applied.find((modRow) => modRow.slug === "ring-ward");
    expect(ring).toEqual({
      slug: "ring-ward",
      type: "item",
      value: 1,
      from: "ring-ward (item Ring)",
      source: { kind: "item", id: "ent_ring", name: "Ring" },
    });
    expect(ac.applied.some((modRow) => modRow.slug === "self-only")).toBe(false);

    const will = effective(state, "ent_a", "will");
    expect(will.applied.find((modRow) => modRow.slug === "courage")).toMatchObject({
      from: "courage (aura Bystander)",
      source: { kind: "aura", id: "ent_d", name: "Bystander" },
    });
    expect(effective(state, "ent_d", "will").applied.some((modRow) => modRow.slug === "courage")).toBe(true);
    expect(effective(state, "ent_d", "ac").applied.find((modRow) => modRow.slug === "self-only")?.from).toBe("self-only");
    expect(effective(state, "ent_d", "ac").applied.find((modRow) => modRow.slug === "self-only")?.source).toBeUndefined();

    expect(effective(state, "ent_a", "fortitude").value).toBe(3);
    expect(effective(state, "ent_child", "fortitude").value).toBe(3);
    expect(effective(state, "ent_sib", "fortitude").value).toBe(2);
    expect(effective(state, "ent_sib", "reflex").value).toBe(3);
    expect(effective(state, "ent_a", "reflex").applied.find((modRow) => modRow.slug === "world-blessing")?.from).toBe(
      "world-blessing (map World)",
    );

    const worldHooks = collectHooks(state, ["ent_a", "ent_d"]).filter((item) => item.effect.id === "eff_world");
    expect(worldHooks).toHaveLength(1);
    expect(worldHooks[0]?.appliesTo).toBe("ent_a");

    const deep = initialWorldState("camp", "Deep");
    deep.entities["ent_w"] = creature("ent_w", "Wearer", "world");
    let carrier = "ent_w";
    for (let depth = 1; depth <= MAX_CARRY_DEPTH + 1; depth += 1) {
      const id = `ent_${depth}`;
      deep.entities[id] = item(id, `L${depth}`, carrier, [mod(`eff_${depth}`, `d${depth}`, "ac", depth, "carrier", "item")]);
      carrier = id;
    }
    const walked = scopeWalk(normalizeState(deep), "ent_w").map((bearer) => bearer.id);
    expect(walked).toContain("ent_4");
    expect(walked).not.toContain("ent_5");
    const deepAc = effective(normalizeState(deep), "ent_w", "ac");
    expect(deepAc.applied.some((modRow) => modRow.slug === "d4")).toBe(true);
    expect(deepAc.applied.some((modRow) => modRow.slug === "d5")).toBe(false);
    expect(deepAc.ignored.some((modRow) => modRow.slug === "d5")).toBe(false);
  });

  test("a carried sword reduces damage to the wielder", () => {
    const state = scene();
    const result = must(execute(state, env({ kind: "damage", target: "ent_a", amount: 8, type: "slashing" }, "dmg")));
    const dealt = result.events.find((event) => event.command.type === "damageDealt");
    expect(dealt?.command.payload).toMatchObject({ raw: 8, afterIwr: 5, amount: 5, target: "ent_a" });
    const ada = result.state.entities["ent_a"];
    expect(ada && ada.kind === "creature" && ada.fields.hp.current).toBe(35);
  });

  test("old hooks without reach stay self, and old states gain empty effects", () => {
    const state = scene();
    const ada = state.entities["ent_a"];
    if (!ada || ada.kind !== "creature") {
      throw new Error("ada");
    }
    ada.fields.effects = [
      {
        id: "eff_fr",
        slug: "frightened",
        kind: "other",
        value: 2,
        duration: { kind: "unlimited" },
        hooks: [{ kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: -2 } }],
      },
    ];
    const normalized = normalizeState(state);
    const perception = effective(normalized, "ent_a", "perception");
    const frightened = perception.applied.find((modRow) => modRow.slug === "frightened");
    expect(frightened?.from).toBe("frightened 2");
    expect(frightened?.source).toBeUndefined();

    const legacy = initialWorldState("camp", "Old");
    const bareItem = item("ent_i", "Token", "missing");
    delete (bareItem.fields as { effects?: unknown }).effects;
    const bareMap = { ...legacy.maps["world"]! } as { effects?: unknown };
    delete bareMap.effects;
    const filled = normalizeState({
      ...legacy,
      entities: { ent_i: bareItem },
      maps: { world: bareMap as MapNode },
    });
    const stored = filled.entities["ent_i"];
    expect(stored && stored.kind === "item" && stored.fields.effects).toEqual([]);
    expect(filled.maps["world"]?.effects).toEqual([]);
  });

  test("addEffect and removeEffect on an item and a map undo and fold", () => {
    let state = initialWorldState("camp", "Fx");
    state.rng = seedRng("fx");
    state = must(
      execute(state, env({ kind: "spawnEntity", from: { freeform: { name: "Ring", kind: "item" } }, at: { kind: "map", mapId: "world" } }, "sp")),
    ).state;
    const effect = {
      slug: "ring-ward",
      kind: "item" as const,
      duration: { kind: "unlimited" as const },
      hooks: [{ kind: "modifier" as const, reach: "carrier" as const, mod: { slug: "ring-ward", type: "item" as const, selector: "ac" as const, value: 1 } }],
    };
    const addedItem = must(execute(state, env({ kind: "addEffect", target: "ent_sp", effect }, "ai")));
    expect(addedItem.events.some((event) => event.command.type === "addEffect")).toBe(true);
    const ring = addedItem.state.entities["ent_sp"];
    expect(ring && ring.kind === "item" && ring.fields.effects).toHaveLength(1);
    const itemEffectId = ring && ring.kind === "item" ? ring.fields.effects[0]?.id : undefined;
    const removedItem = must(execute(addedItem.state, env({ kind: "removeEffect", target: "ent_sp", effectId: itemEffectId }, "ri")));
    expect(removedItem.events.some((event) => event.command.type === "removeEffect")).toBe(true);
    const itemEvents = [...addedItem.events, ...removedItem.events];
    const foldedItem = fold(state, itemEvents);
    const foldedRing = foldedItem.entities["ent_sp"];
    expect(foldedRing && foldedRing.kind === "item" && foldedRing.fields.effects).toEqual([]);
    expect(canonicalJson(foldedItem)).toBe(canonicalJson(removedItem.state));
    const undoneItem = normalizeState(applyInverseHistory(removedItem.state, itemEvents, state.version));
    const back = undoneItem.entities["ent_sp"];
    expect(back && back.kind === "item" && back.fields.effects).toEqual([]);

    const mapEffect = {
      slug: "blessed",
      kind: "other" as const,
      duration: { kind: "unlimited" as const },
      hooks: [{ kind: "modifier" as const, reach: "map" as const, mod: { slug: "blessed", type: "status" as const, selector: "fortitude" as const, value: 1 } }],
    };
    const addedMap = must(execute(state, env({ kind: "addEffect", target: "world", effect: mapEffect }, "am")));
    expect(addedMap.state.maps["world"]?.effects.map((entry) => entry.slug)).toContain("blessed");
    const mapEffectId = addedMap.state.maps["world"]?.effects.find((entry) => entry.slug === "blessed")?.id;
    const removedMap = must(execute(addedMap.state, env({ kind: "removeEffect", target: "world", effectId: mapEffectId }, "rm")));
    expect(removedMap.state.maps["world"]?.effects.map((entry) => entry.slug)).not.toContain("blessed");
    const events = [...addedMap.events, ...removedMap.events];
    expect(fold(state, events).maps["world"]?.effects.map((entry) => entry.slug)).not.toContain("blessed");
    expect(normalizeState(applyInverseHistory(removedMap.state, events, 0)).maps["world"]?.effects.map((e) => e.slug)).toEqual(
      state.maps["world"]?.effects.map((e) => e.slug),
    );
  });

  test("collected hook order is deterministic: walk order, then effect order, then hook order", () => {
    const state = scene();
    const ada = state.entities["ent_a"];
    if (!ada || ada.kind !== "creature") {
      throw new Error("ada");
    }
    ada.fields.effects = [
      {
        id: "eff_two",
        slug: "two-hooks",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [
          { kind: "modifier", mod: { slug: "h0", type: "status", selector: "ac", value: 1 } },
          { kind: "modifier", mod: { slug: "h1", type: "status", selector: "will", value: 1 } },
        ],
      },
    ];
    const order = (s: WorldState): string[] =>
      collectHooks(s, ["ent_a"]).map((item) => `${item.bearer.kind}:${item.bearer.id}/${item.effect.id}#${item.hookIndex}`);
    const expected = [
      "entity:ent_a/eff_two#0",
      "entity:ent_a/eff_two#1",
      "entity:ent_sword/eff_sword#0",
      "entity:ent_ring/eff_ring#0",
      "entity:ent_d/eff_aura#0",
      "map:map_a/eff_hall#0",
      "map:world/eff_world#0",
    ];
    expect(order(state)).toEqual(expected);
    // Insertion order of the entity record must not matter.
    const shuffled = { ...state, entities: Object.fromEntries(Object.entries(state.entities).reverse()) };
    expect(order(shuffled)).toEqual(expected);
  });

  test("a hook reached from actor and target is collected once but matches when.self target", () => {
    const state = scene();
    state.maps["map_a"]!.effects = [
      {
        id: "eff_ground",
        slug: "soft-ground",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [{ kind: "before", on: "applyDamage", reach: "map", when: { self: "target" }, op: { op: "reduceDamage", by: 2 } }],
      },
    ];
    const step = { id: "s", depth: 0, kind: "applyDamage" as const, params: { target: "ent_d", amount: 8, type: "slashing" } };
    const collected = collectHooks(state, ["ent_a", "ent_d"]).filter((item) => item.effect.id === "eff_ground");
    expect(collected).toHaveLength(1);
    expect(collected[0]?.appliesTo).toBe("ent_a");
    expect(collected[0]?.appliesToAll).toEqual(["ent_a", "ent_d"]);
    expect(matchingHooks(collected, "before", step as never, "ent_a")).toHaveLength(1);
    const result = must(execute(state, env({ kind: "damage", target: "ent_d", amount: 8, type: "slashing" }, "dmg2")));
    const dealt = result.events.find((event) => event.command.type === "damageDealt");
    expect(dealt?.command.payload).toMatchObject({ raw: 8, amount: 6, target: "ent_d" });
  });

  test("a bystander's self hook never leaks, its aura does, on an unrelated map nothing applies", () => {
    const state = scene();
    expect(effective(state, "ent_a", "ac").applied.map((row) => row.slug)).not.toContain("self-only");
    expect(effective(state, "ent_a", "will").applied.map((row) => row.slug)).toContain("courage");
    expect(effective(state, "ent_sib", "will").applied.map((row) => row.slug)).not.toContain("courage");
    expect(effective(state, "ent_child", "will").applied.map((row) => row.slug)).not.toContain("courage");
  });
});
