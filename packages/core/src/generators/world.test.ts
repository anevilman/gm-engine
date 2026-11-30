import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import "../registry.generated.ts";
import { initialWorldState } from "../state.ts";
import type { CommandResult, WorldState } from "../types.ts";
import { buildGeneratorCatalog } from "./load.ts";
import type { GeneratorCatalog } from "./types.ts";
import { listWorldGenerators, WORLD_GENERATOR_TAG } from "./world-catalog.ts";

const contentDir = join(import.meta.dir, "../../../content/generators");

function loadDir(dir: string): GeneratorCatalog {
  const docs = readdirSync(dir)
    .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
    .sort()
    .map((file) => ({ text: readFileSync(join(dir, file), "utf8"), file }));
  const built = buildGeneratorCatalog(docs);
  if (!built.ok) {
    throw new Error(`${built.file ?? built.generatorId}:${built.line} ${built.detail}`);
  }
  return built.catalog;
}

function loadText(docs: { file: string; text: string }[]): GeneratorCatalog {
  const built = buildGeneratorCatalog(docs);
  if (!built.ok) {
    throw new Error(`${built.file ?? built.generatorId}:${built.line} ${built.detail}`);
  }
  return built.catalog;
}

function envelope(generatorId: string, cmdId: string, seed?: string, actor: { kind: "gm" } | { kind: "player"; pcId: string } = { kind: "gm" }) {
  return {
    cmdId,
    source: "player" as const,
    actor,
    visibility: "all" as const,
    command: seed ? { kind: "createWorld" as const, generatorId, seed } : { kind: "createWorld" as const, generatorId },
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function placed(state: WorldState, generatorId: string) {
  return [
    ...Object.values(state.maps).filter((map) => map.sourceGeneratorId === generatorId),
    ...Object.values(state.entities).filter((entity) => entity.kind !== "activity" && entity.sourceGeneratorId === generatorId),
  ];
}

describe("world generators", () => {
  const shipped = loadDir(contentDir);

  test("every shipped table loads and the embed matches the yaml", () => {
    const files = readdirSync(contentDir)
      .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
      .sort();
    expect(files.length).toBeGreaterThan(0);
    expect([...shipped.tables.keys()].sort()).toEqual(files.map((file) => file.replace(/\.ya?ml$/, "")));
    const embedded = JSON.parse(readFileSync(join(contentDir, "embedded.json"), "utf8")) as { file: string; text: string }[];
    expect(embedded.map((doc) => doc.file)).toEqual(files);
    for (const doc of embedded) {
      expect(doc.text).toBe(readFileSync(join(contentDir, doc.file), "utf8").replace(/\r\n/g, "\n"));
    }
  });

  test("the picker lists only generators that output a map tagged from the catalog constant", () => {
    const rows = listWorldGenerators(shipped);
    expect(rows).toEqual([{ id: "world.classic-fantasy", label: "Classic fantasy", license: "own" }]);
    expect(shipped.tables.has("site.ruin")).toBe(true);
    expect(shipped.tables.has("region.province")).toBe(true);
    const sample = loadText([
      {
        file: "world.sample.yaml",
        text: `id: world.sample\nlicense: own\nentries:\n  - weight: 1\n    output: map\n    kind: region\n    tags: [${WORLD_GENERATOR_TAG}]\n    name: Sample\n`,
      },
      {
        file: "site.sample.yaml",
        text: "id: site.sample\nlicense: own\nentries:\n  - weight: 1\n    output: map\n    kind: site\n    tags: [site]\n    name: Shed\n",
      },
    ]);
    expect(listWorldGenerators(sample).map((row) => row.id)).toEqual(["world.sample"]);
    const runner = readFileSync(join(import.meta.dir, "runner.ts"), "utf8");
    expect(runner.includes("WORLD_GENERATOR_TAG")).toBe(false);
    expect(runner.includes("world-catalog")).toBe(false);
  });

  test("createWorld rejects a non-world generator, an unknown id, a missing catalog, and a non-region root", () => {
    const start = initialWorldState("camp", "Test");
    const pocket = execute(start, envelope("fixture.pocket", "p"), { generators: loadDir(join(import.meta.dir, "../__fixtures__/generators")) });
    expect(pocket.ok).toBe(false);
    if (!pocket.ok) {
      expect(pocket.reason).toBe("invariant");
      expect(pocket.detail).toBe("not a world generator");
    }
    expect(start.version).toBe(0);
    expect(start.worldMapId).toBe("world");

    const unknown = execute(initialWorldState("camp", "Test"), envelope("world.missing", "u"), { generators: shipped });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.reason).toBe("unknownRef");
    }

    const bare = execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", "b", "north"));
    expect(bare.ok).toBe(false);
    if (!bare.ok) {
      expect(bare.detail).toBe("no generator catalog");
    }

    const bad = loadText([
      {
        file: "world.bad-site.yaml",
        text: `id: world.bad-site\nlicense: own\nentries:\n  - weight: 1\n    output: map\n    kind: site\n    tags: [${WORLD_GENERATOR_TAG}]\n    name: ""\n`,
      },
    ]);
    const fresh = initialWorldState("camp", "Test");
    const site = execute(fresh, envelope("world.bad-site", "bad", "north"), { generators: bad });
    expect(site.ok).toBe(false);
    if (!site.ok) {
      expect(site.reason).toBe("invariant");
    }
    expect(fresh.version).toBe(0);
    expect(fresh.worldMapId).toBe("world");

    const denied = execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", "no", "north", { kind: "player", pcId: "ent_pc" }), {
      generators: shipped,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("notPermitted");
      expect(denied.denial?.command.type).toBe("denial");
    }
  });

  test("the same seed rebuilds the same tree and a later seed ignores earlier rolls", () => {
    const first = must(execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", "w1", "north"), { generators: shipped }));
    const second = must(execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", "w1", "north"), { generators: shipped }));
    expect(canonicalJson(first.state)).toBe(canonicalJson(second.state));
    expect(canonicalJson(fold(initialWorldState("camp", "Test"), first.events))).toBe(canonicalJson(first.state));
    expect(first.events[0]?.command.type).toBe("createWorld");
    expect(first.events[0]?.patches.some((patch) => patch.path[0] === "rng")).toBe(true);
    expect(first.events.some((event) => event.command.type === "generated")).toBe(true);

    const rolled = must(
      execute(initialWorldState("camp", "Test"), {
        cmdId: "r1",
        source: "player",
        actor: { kind: "gm" },
        visibility: "all",
        command: { kind: "roll", formula: "1d20" },
      }),
    );
    const after = must(execute(rolled.state, envelope("world.classic-fantasy", "w1", "north"), { generators: shipped }));
    expect(after.state.version).not.toBe(first.state.version);
    expect(canonicalJson(after.state.maps)).toBe(canonicalJson(first.state.maps));
    expect(canonicalJson(after.state.entities)).toBe(canonicalJson(first.state.entities));
    expect(after.state.worldMapId).toBe(first.state.worldMapId);
    expect(after.state.generationFlags).toEqual(first.state.generationFlags);
    expect(canonicalJson(after.state.rng)).toBe(canonicalJson(first.state.rng));
  });

  test("classic fantasy rolls a tagged root, loose results, and deferred markers", () => {
    const result = must(execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", "w1", "north"), { generators: shipped }));
    const state = result.state;
    const root = state.maps[state.worldMapId];
    expect(root).toBeDefined();
    expect(state.worldMapId).not.toBe("world");
    expect(state.maps["world"]).toBeDefined();
    expect(root?.kind).toBe("region");
    expect(root?.parentMapId).toBeNull();
    expect(root?.unplaced).not.toBe(true);
    expect(root?.generationTags).toContain(WORLD_GENERATOR_TAG);
    const tagged = Object.values(state.maps).filter((map) => map.generationTags?.includes(WORLD_GENERATOR_TAG));
    expect(tagged.map((map) => map.id)).toEqual([state.worldMapId]);
    expect(root?.effects.map((effect) => effect.slug)).toEqual(state.maps["world"]?.effects.map((effect) => effect.slug));
    expect(root?.effects.length).toBeGreaterThan(0);
    expect(placed(state, "region.province").length).toBeGreaterThan(1);
    expect(placed(state, "settlement.hamlet").length).toBeGreaterThan(1);
    const looseMaps = Object.values(state.maps).filter((map) => map.unplaced === true);
    expect(looseMaps.some((map) => map.sourceGeneratorId === "site.waystone" && map.parentMapId === null && map.looseTags?.join() === "region")).toBe(true);
    expect(looseMaps.every((map) => map.parentMapId === null)).toBe(true);
    const looseEntities = Object.values(state.entities).filter((entity) => entity.kind !== "activity" && entity.unplaced === true);
    expect(looseEntities.filter((entity) => entity.sourceGeneratorId === "faction.company").every((entity) => entity.looseTags?.join() === "region,settlement")).toBe(true);
    expect(looseEntities.some((entity) => entity.sourceGeneratorId === "npc.wanderer" && entity.looseTags?.join() === "settlement,site")).toBe(true);
    expect(looseEntities.length).toBeGreaterThan(0);
    expect(looseEntities.every((entity) => entity.location.kind === "map" && entity.location.mapId === state.worldMapId)).toBe(true);
    expect(root?.pendingGenerators?.[0]).toMatchObject({ deferred: true, generator: "npc.rumor" });
    expect(placed(state, "npc.rumor")).toEqual([]);
    expect(placed(state, "npc.acolyte")).toEqual([]);
    expect(state.generationFlags).toEqual([]);
    expect([...Object.values(state.maps), ...Object.values(state.entities)].some((node) => node.name === "")).toBe(true);
  });

  test("several seeds finish without depth or quota flags", () => {
    for (const seed of ["north", "south", "east", "west", "harbor"]) {
      const result = must(execute(initialWorldState("camp", "Test"), envelope("world.classic-fantasy", `w-${seed}`, seed), { generators: shipped }));
      expect(result.state.generationFlags).toEqual([]);
      expect(result.state.maps[result.state.worldMapId]?.generationTags).toContain(WORLD_GENERATOR_TAG);
      expect(result.events.some((event) => event.command.type === "generated")).toBe(true);
    }
  });
});
