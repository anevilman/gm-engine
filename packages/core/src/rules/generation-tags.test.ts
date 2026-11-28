import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { initialWorldState } from "../state.ts";
import type { EffectInstance, Entity, Step } from "../types.ts";
import { collectStepModifiers } from "./effective.ts";
import { hasTag, whenMatches } from "./hooks.ts";

function creature(id: string): Entity {
  return {
    id,
    name: id,
    kind: "pc",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "player", playerId: "local" },
    pins: [],
    generationTags: ["coastal", "attack", "no-perception"],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      side: "party",
      ac: 16,
      hp: { current: 10, temp: 0, max: 10 },
      perception: 2,
      saves: { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      strikes: [],
      effects: [],
    },
  };
}

function coastalMod(slug: string): EffectInstance {
  return {
    id: `eff_${slug}`,
    slug,
    kind: "other",
    duration: { kind: "unlimited" },
    hooks: [
      {
        kind: "modifier",
        on: "attackRoll",
        when: { trait: "coastal" },
        mod: { slug, type: "status", selector: "attack-roll", value: 1 },
      },
    ],
  };
}

describe("generation tags", () => {
  test("a generation tag never trips a rules hook", () => {
    const state = initialWorldState("camp", "Test");
    const actor = creature("ent_a");
    if (actor.kind !== "pc") {
      throw new Error("expected pc");
    }
    actor.fields.effects = [coastalMod("on-actor")];
    state.entities["ent_a"] = actor;
    const ally = creature("ent_b");
    if (ally.kind !== "pc") {
      throw new Error("expected pc");
    }
    ally.fields.effects = [
      {
        id: "eff_ally",
        slug: "ally-mark",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [
          {
            kind: "modifier",
            on: "attackRoll",
            when: { allyTrait: "coastal" },
            mod: { slug: "ally-mark", type: "status", selector: "attack-roll", value: 1 },
          },
        ],
      },
    ];
    state.entities["ent_b"] = ally;
    const world = state.maps[state.worldMapId];
    if (!world) {
      throw new Error("missing root");
    }
    world.generationTags = ["coastal", "world"];
    world.effects = [
      {
        id: "eff_on-map",
        slug: "on-map",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [
          {
            kind: "modifier",
            on: "attackRoll",
            reach: "map",
            when: { trait: "coastal" },
            mod: { slug: "on-map", type: "circumstance", selector: "attack-roll", value: 1 },
          },
        ],
      },
    ];

    const plain: Step = { kind: "attackRoll", params: { traits: ["attack"], who: "ent_a" } };
    const tagged: Step = { kind: "attackRoll", params: { traits: ["attack", "coastal"], who: "ent_a" } };
    const missed = collectStepModifiers(state, plain, "ent_a", "attack:strike");
    expect(missed.map((mod) => mod.slug)).not.toContain("on-actor");
    expect(missed.map((mod) => mod.slug)).not.toContain("on-map");
    const hit = collectStepModifiers(state, tagged, "ent_a", "attack:strike");
    expect(hit.map((mod) => mod.slug)).toContain("on-actor");
    expect(hit.map((mod) => mod.slug)).toContain("on-map");

    const allyStep: Step = { kind: "attackRoll", params: { who: "ent_a" } };
    const allyArgs = { actor: "ent_b", appliesTo: "ent_b", step: allyStep, state, bearerId: "ent_b" };
    expect(whenMatches({ allyTrait: "coastal" }, allyArgs)).toBe(false);
    if (actor.kind === "pc") {
      actor.fields.traits = ["coastal"];
    }
    expect(whenMatches({ allyTrait: "coastal" }, allyArgs)).toBe(true);

    const start: Step = { kind: "startActivity", params: { kind: "strike" } };
    const startArgs = { actor: "ent_a", appliesTo: "ent_a", step: start, state };
    expect(whenMatches({ activityTraits: ["coastal"] }, startArgs)).toBe(false);
    expect(whenMatches({ activityTraits: ["attack"] }, startArgs)).toBe(true);
    expect(whenMatches({ activityTraits: ["attack"] }, { ...startArgs, step: plain })).toBe(false);

    expect(hasTag(state, "ent_a", "coastal")).toBe(false);
    expect(hasTag(state, "ent_a", "no-perception")).toBe(false);
    if (actor.kind === "pc") {
      actor.fields.effects.push({
        id: "eff_tag",
        slug: "mark",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [{ kind: "tag", tag: "coastal" }],
      });
    }
    expect(hasTag(state, "ent_a", "coastal")).toBe(true);
    expect(hasTag(state, "ent_a", "no-perception")).toBe(false);
  });
});
