import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ACTIVITY_KINDS } from "./types.ts";
import { activityRegistry } from "./registry.generated.ts";
import { buildRegistry } from "./registry.ts";
import { coreWorldEffects } from "./rules/core/index.ts";
import { execute } from "./execute.ts";
import { initialWorldState } from "./state.ts";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === "__fixtures__") {
        continue;
      }
      out.push(...walk(full));
      continue;
    }
    out.push(full);
  }
  return out;
}

describe("shipped content", () => {
  test("ACTIVITY_KINDS equals the shipped kinds", () => {
    expect([...ACTIVITY_KINDS]).toEqual([
      "strike",
      "power-attack",
      "raise-a-shield",
      "start-turn",
      "end-turn",
      "stride",
      "step",
      "crawl",
      "stand",
      "drop-prone",
      "recovery-check",
      "goblin-scuttle",
    ]);
    expect(activityRegistry.size).toBe(ACTIVITY_KINDS.length);
  });

  test("no shipped activity, step, hook, effect or content id starts with test-", () => {
    for (const kind of ACTIVITY_KINDS) {
      expect(kind.startsWith("test-")).toBe(false);
    }
    for (const effect of coreWorldEffects()) {
      expect(effect.id.startsWith("test-")).toBe(false);
      expect(effect.slug.startsWith("test-")).toBe(false);
    }
    const src = join(import.meta.dir);
    for (const file of walk(src)) {
      if (file.endsWith(".test.ts") || file.includes("/__fixtures__/")) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      if (file.includes("/rules/activities/") && /test-/.test(file)) {
        throw new Error(`fixture activity shipped: ${file}`);
      }
      if (!file.endsWith(".test.ts") && file.includes("__fixtures__")) {
        throw new Error(`non-test path under fixtures: ${file}`);
      }
      void text;
    }
    const activitiesDir = join(src, "rules/activities");
    for (const name of readdirSync(activitiesDir)) {
      expect(name.startsWith("test-")).toBe(false);
      expect(name).not.toBe("engine-steps.activity.ts");
    }
  });

  test("no non-test file imports __fixtures__", () => {
    const hits: string[] = [];
    for (const file of walk(join(import.meta.dir))) {
      if (file.endsWith(".test.ts") || file.includes("/__fixtures__/")) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      if (text.includes("__fixtures__")) {
        hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });

  test("rules/ has no conditions.ts, consequences.ts, or turn.ts", () => {
    const rules = join(import.meta.dir, "rules");
    const names = readdirSync(rules);
    expect(names).not.toContain("conditions.ts");
    expect(names).not.toContain("consequences.ts");
    expect(names).not.toContain("turn.ts");
    expect(names).not.toContain("test-content.ts");
  });

  test("hook on check or unknown kind fails buildRegistry; addEffect rejects it", () => {
    expect(() =>
      buildRegistry([{ def: { kind: "after", on: "check" }, source: "fake.ts" }], ["after"]),
    ).toThrow(/unknown hook on "check"/);
    expect(() =>
      buildRegistry([{ def: { kind: "after", on: "not-a-step" }, source: "fake.ts" }], ["after"]),
    ).toThrow(/unknown hook on/);
    const state = initialWorldState("camp", "Test");
    state.entities["ent_a"] = {
      id: "ent_a",
      name: "A",
      kind: "creature",
      location: { kind: "map", mapId: "world" },
      notes: { public: "", gm: "" },
      controller: { kind: "gm" },
      pins: [],
      fields: {
        level: 1,
        size: "med",
        traits: [],
        ac: 10,
        hp: { current: 8, temp: 0, max: 8 },
        perception: 0,
        saves: { fortitude: 0, reflex: 0, will: 0 },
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
    const bad = execute(state, {
      cmdId: "bad",
      source: "player",
      actor: { kind: "player", playerId: "local" },
      visibility: "all",
      command: {
        kind: "addEffect",
        target: "ent_a",
        effect: {
          slug: "x",
          kind: "other",
          duration: { kind: "unlimited" },
          hooks: [{ kind: "after", on: "check", push: [] }],
        },
      },
    });
    expect(bad.ok).toBe(false);
  });

  test("/startActivity test-damage is unknown in production", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_a"] = {
      id: "ent_a",
      name: "A",
      kind: "creature",
      location: { kind: "map", mapId: "world" },
      notes: { public: "", gm: "" },
      controller: { kind: "gm" },
      pins: [],
      fields: {
        level: 1,
        size: "med",
        traits: [],
        ac: 10,
        hp: { current: 8, temp: 0, max: 8 },
        perception: 0,
        saves: { fortitude: 0, reflex: 0, will: 0 },
        speed: 25,
        skills: {},
        immunities: [],
        resistances: [],
        weaknesses: [],
        strikes: [],
        effects: [],
      },
    };
    const result = execute(state, {
      cmdId: "td",
      source: "player",
      actor: { kind: "player", playerId: "local" },
      visibility: "all",
      command: { kind: "startActivity", activity: "test-damage", actor: "ent_a", targets: [] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("unknown activity");
    }
  });
});
