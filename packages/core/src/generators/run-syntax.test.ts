import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { normalizeRun, parseRun } from "./run-syntax.ts";
import type { RunSpec } from "./types.ts";

const DOC = readFileSync(join(import.meta.dir, "../../../../docs/plan/generators.md"), "utf8");

/** Compact string and the long form that must normalize to the same object. */
const PAIRS: { text: string; long: RunSpec }[] = [
  { text: "1d4 npc.villager", long: { count: { formula: "1d4" }, generator: "npc.villager" } },
  { text: "1 npc.captain unique", long: { count: { fixed: 1 }, generator: "npc.captain", unique: "run" } },
  { text: "30% site.sea-cave as loose", long: { chance: 30, generator: "site.sea-cave", attach: "loose" } },
  { text: "pick table.village-trouble", long: { pick: "table.village-trouble" } },
  { text: "each map[settlement] town.market", long: { each: { kind: "map", tags: ["settlement"] }, generator: "town.market" } },
  { text: "ref map[region]", long: { ref: { kind: "map", tags: ["region"] } } },
  { text: "deferred 2d6 npc.villager", long: { deferred: true, count: { formula: "2d6" }, generator: "npc.villager" } },
  { text: "1d3+2 region.temperate", long: { count: { formula: "1d3+2" }, generator: "region.temperate" } },
  { text: "2d4 faction.major as loose", long: { count: { formula: "2d4" }, generator: "faction.major", attach: "loose" } },
  { text: "ref entity[faction]", long: { ref: { kind: "entity", tags: ["faction"] } } },
  { text: "1d2 site.flooded-house", long: { count: { formula: "1d2" }, generator: "site.flooded-house" } },
  { text: "each map[region] settlement.capital", long: { each: { kind: "map", tags: ["region"] }, generator: "settlement.capital" } },
  { text: "1 npc.harbormaster unique", long: { count: { fixed: 1 }, generator: "npc.harbormaster", unique: "run" } },
  { text: "1 npc.captain unique world", long: { count: { fixed: 1 }, generator: "npc.captain", unique: "world" } },
  { text: "1d4 npc.villager at-most 2", long: { count: { formula: "1d4" }, generator: "npc.villager", atMost: { fixed: 2 } } },
  { text: "1 npc.villager at-least 3", long: { count: { fixed: 1 }, generator: "npc.villager", atLeast: { fixed: 3 } } },
  { text: "1 site.sea-cave as ancestor[region]", long: { count: { fixed: 1 }, generator: "site.sea-cave", attach: { ancestor: "region" } } },
  {
    text: "each map[settlement] within map[region] town.market",
    long: {
      each: { kind: "map", tags: ["settlement"] },
      within: { kind: "map", tags: ["region"] },
      generator: "town.market",
    },
  },
  { text: "1 npc.captain as child", long: { count: { fixed: 1 }, generator: "npc.captain", attach: "child" } },
  {
    text: "deferred each map[settlement] town.market",
    long: { deferred: true, each: { kind: "map", tags: ["settlement"] }, generator: "town.market" },
  },
  {
    text: "30% 1d4 npc.villager",
    long: { chance: 30, count: { formula: "1d4" }, generator: "npc.villager" },
  },
  { text: "1 npc.captain as loose unique", long: { count: { fixed: 1 }, generator: "npc.captain", unique: "run", attach: "loose" } },
  {
    text: "2 faction.company as loose[region,settlement]",
    long: { count: { fixed: 2 }, generator: "faction.company", attach: "loose", looseTags: ["region", "settlement"] },
  },
];

function docRuns(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    const raw = match[1]?.trim();
    if (raw) {
      found.add(raw);
    }
  }
  for (const line of text.split(/\r?\n/)) {
    const quoted = line.match(/^\s*-\s+"([^"]+)"\s*$/);
    if (quoted?.[1]) {
      found.add(quoted[1].trim());
    }
    const plain = line.match(/^\s*-\s+([^"#][^#]*?)\s*$/);
    const body = plain?.[1]?.trim();
    if (body && !body.includes(":") && !body.startsWith("{") && !body.startsWith("[")) {
      found.add(body);
    }
  }
  return [...found];
}

describe("run syntax", () => {
  test("every complete run string in generators.md is paired with its long form", () => {
    const paired = new Set(PAIRS.map((pair) => pair.text));
    const missing = docRuns(DOC).filter((text) => parseRun(text).ok && !paired.has(text));
    expect(missing).toEqual([]);
  });

  test("compact strings match the long form", () => {
    for (const pair of PAIRS) {
      const compact = parseRun(pair.text);
      const long = normalizeRun(pair.long);
      expect(compact.ok).toBe(true);
      expect(long.ok).toBe(true);
      if (compact.ok && long.ok) {
        expect(JSON.stringify(compact.run)).toBe(JSON.stringify(long.run));
      }
    }
  });

  test("unique true is the run scope, and as child is omitted", () => {
    const unique = normalizeRun({ count: 1, generator: "npc.captain", unique: true });
    const child = parseRun("1 npc.captain as child");
    expect(unique.ok && unique.run.unique).toBe("run");
    expect(child.ok && child.run.attach).toBeUndefined();
    expect(child.ok && child.run).toEqual({ count: { fixed: 1 }, generator: "npc.captain" });
  });
});
