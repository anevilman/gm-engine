import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "./canonical.ts";
import { parseCommand } from "./commands/schemas.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { buildGeneratorCatalog } from "./generators/load.ts";
import type { GeneratorCatalog } from "./generators/types.ts";
import { applyInverseHistory } from "./patch.ts";
import "./registry.generated.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandResult, FeatureAttribute, WorldState } from "./types.ts";
import { SCHEMA_VERSION } from "./types.ts";

function loadText(docs: { file: string; text: string }[]): GeneratorCatalog {
  const built = buildGeneratorCatalog(docs);
  if (!built.ok) {
    throw new Error(`${built.generatorId}:${built.line} ${built.detail}`);
  }
  return built.catalog;
}

function loadDir(dir: string): GeneratorCatalog {
  const docs = readdirSync(dir)
    .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
    .sort()
    .map((file) => ({ text: readFileSync(join(dir, file), "utf8"), file }));
  return loadText(docs);
}

const stack = `id: fixture.attr-stack
license: own
entries:
  - weight: 1
    output: attribute
    name: mannerism
    value: clips his sentences
    tags: [speech, conversation]
  - weight: 1
    output: attribute
    name: mannerism
    value: smiles before answering
    tags: [speech]
`;

const single = `id: fixture.attr-single
license: own
single: true
entries:
  - weight: 1
    output: attribute
    name: eye_color
    value: grey
    tags: [appearance, visual]
  - weight: 1
    output: attribute
    name: eye_color
    value: green
    tags: [appearance, visual]
`;

const climate = `id: fixture.attr-climate
license: own
single: true
entries:
  - weight: 1
    output: attribute
    name: climate
    value: mild and wet
    tags: [climate]
`;

const host = `id: fixture.attr-host
license: own
entries:
  - weight: 1
    output: entity
    kind: npc
    tags: [npc]
    name: Host
    run:
      - "2 fixture.attr-stack"
      - "2 fixture.attr-single"
      - "1 fixture.attr-climate"
`;

function fixtureCatalog(): GeneratorCatalog {
  return loadText([
    { file: "stack.yaml", text: stack },
    { file: "single.yaml", text: single },
    { file: "climate.yaml", text: climate },
    { file: "host.yaml", text: host },
  ]);
}

function env(command: Command, cmdId: string, actor: { kind: "gm" } | { kind: "player"; pcId: string } | { kind: "ai"; role: "assistant" } = { kind: "gm" }) {
  return {
    cmdId,
    source: actor.kind === "ai" ? ("ai" as const) : ("player" as const),
    actor,
    visibility: "gm" as const,
    command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function nonActivity(state: WorldState) {
  return Object.values(state.entities).filter((entity) => entity.kind !== "activity");
}

function named(features: readonly FeatureAttribute[] | undefined, name: string): FeatureAttribute[] {
  return (features ?? []).filter((feature) => feature.name === name);
}

describe("feature attributes", () => {
  test("schemas accept a feature command and reject a list value", () => {
    expect(parseCommand({ kind: "addFeature", id: "ent_a", name: "eye_color", value: "grey", tags: ["appearance"] }).ok).toBe(true);
    expect(parseCommand({ kind: "editFeature", id: "ent_a", featureId: "fea_1", value: "green" }).ok).toBe(true);
    expect(parseCommand({ kind: "removeFeature", id: "ent_a", featureId: "fea_1" }).ok).toBe(true);
    expect(parseCommand({ kind: "pinFeature", id: "ent_a", featureId: "fea_1" }).ok).toBe(true);
    expect(parseCommand({ kind: "rerollHost", id: "ent_a" }).ok).toBe(true);
    expect(parseCommand({ kind: "addFeature", id: "ent_a", name: "eye_color", value: ["grey", "green"] }).ok).toBe(false);
    expect(parseCommand({ kind: "addFeature", id: "ent_a", name: "eye_color" }).ok).toBe(false);
    expect(SCHEMA_VERSION).toBe(19);
  });

  test("a list value, a loose attribute run, and a deferred attribute run fail to load", () => {
    const list = buildGeneratorCatalog([
      {
        file: "list.yaml",
        text: `id: fixture.attr-list
license: own
entries:
  - weight: 1
    output: attribute
    name: eye_color
    value: [grey, green]
`,
      },
    ]);
    expect(list.ok).toBe(false);
    if (!list.ok) {
      expect(list.detail).toBe("value must be one string");
      expect(list.generatorId).toBe("fixture.attr-list");
    }
    const block = buildGeneratorCatalog([
      {
        file: "block.yaml",
        text: `id: fixture.attr-block
license: own
entries:
  - weight: 1
    output: attribute
    name: eye_color
    value:
      - grey
`,
      },
    ]);
    expect(block.ok).toBe(false);
    if (!block.ok) {
      expect(block.detail).toBe("value must be one string");
    }
    const loose = buildGeneratorCatalog([
      { file: "climate.yaml", text: climate },
      {
        file: "loose.yaml",
        text: `id: fixture.attr-loose
license: own
entries:
  - weight: 1
    output: map
    name: Place
    run:
      - 1 fixture.attr-climate as loose
`,
      },
    ]);
    expect(loose.ok).toBe(false);
    if (!loose.ok) {
      expect(loose.detail).toBe("an attribute result cannot be loose");
      expect(loose.generatorId).toBe("fixture.attr-loose");
    }
    const deferred = buildGeneratorCatalog([
      { file: "climate.yaml", text: climate },
      {
        file: "later.yaml",
        text: `id: fixture.attr-later
license: own
entries:
  - weight: 1
    output: entity
    kind: npc
    name: Later
    run:
      - deferred 1 fixture.attr-climate
`,
      },
    ]);
    expect(deferred.ok).toBe(false);
    if (!deferred.ok) {
      expect(deferred.detail).toBe("an attribute result cannot be deferred");
    }
  });

  test("an attribute entry adds features and no map or entity", () => {
    const generators = fixtureCatalog();
    const start = initialWorldState("camp", "Test");
    const only = must(execute(start, env({ kind: "runGenerator", generatorId: "fixture.attr-climate" }, "only"), { generators }));
    expect(Object.keys(only.state.maps)).toEqual(["world"]);
    expect(nonActivity(only.state)).toHaveLength(0);
    const rolled = only.state.maps["world"]?.features ?? [];
    expect(rolled).toHaveLength(1);
    expect(rolled[0]).toMatchObject({ id: "fea_1", name: "climate", value: "mild and wet", sourceGeneratorId: "fixture.attr-climate" });
    expect(rolled[0]?.pinned).toBeUndefined();
    const dice = only.events.flatMap((event) => event.dice ?? []);
    expect(dice.some((roll) => roll.faces.length > 0)).toBe(true);

    const hosted = must(execute(start, env({ kind: "runGenerator", generatorId: "fixture.attr-host" }, "host"), { generators }));
    expect(Object.keys(hosted.state.maps)).toEqual(["world"]);
    expect(nonActivity(hosted.state)).toHaveLength(1);
    const npc = nonActivity(hosted.state)[0];
    expect(npc?.kind).toBe("npc");
    if (!npc) {
      throw new Error("missing host");
    }
    const manners = named(npc.features, "mannerism");
    const eyes = named(npc.features, "eye_color");
    expect(manners).toHaveLength(2);
    expect(new Set(manners.map((feature) => feature.id)).size).toBe(2);
    expect(eyes).toHaveLength(1);
    expect(named(npc.features, "climate")).toHaveLength(1);
    expect(npc.features?.every((feature) => feature.value.length > 0 && !Array.isArray(feature.value))).toBe(true);
    expect(canonicalJson(fold(start, hosted.events))).toBe(canonicalJson(hosted.state));
    const again = must(execute(initialWorldState("camp", "Test"), env({ kind: "runGenerator", generatorId: "fixture.attr-host" }, "host"), { generators }));
    expect(canonicalJson(again.state)).toBe(canonicalJson(hosted.state));
  });

  test("a pinned feature and a GM-edited value survive a reroll of the host", () => {
    const generators = fixtureCatalog();
    const start = initialWorldState("camp", "Test");
    const hosted = must(execute(start, env({ kind: "runGenerator", generatorId: "fixture.attr-host" }, "host"), { generators }));
    const npc = nonActivity(hosted.state)[0];
    if (!npc || !npc.features) {
      throw new Error("missing host");
    }
    const eye = named(npc.features, "eye_color")[0];
    const manner = named(npc.features, "mannerism")[0];
    if (!eye || !manner) {
      throw new Error("missing features");
    }
    const pinned = must(execute(hosted.state, env({ kind: "pinFeature", id: npc.id, featureId: eye.id }, "pin"), { generators }));
    const edited = must(
      execute(pinned.state, env({ kind: "editFeature", id: npc.id, featureId: manner.id, value: "taps the table twice" }, "edit"), { generators }),
    );
    const before = nonActivity(edited.state)[0];
    if (!before) {
      throw new Error("missing host");
    }
    expect(before.features?.find((feature) => feature.id === eye.id)?.pinned).toBe(true);
    expect(before.features?.find((feature) => feature.id === manner.id)).toMatchObject({ value: "taps the table twice", pinned: true });
    const unpinnedIds = (before.features ?? []).filter((feature) => feature.pinned !== true).map((feature) => feature.id);
    expect(unpinnedIds.length).toBeGreaterThan(0);

    const rolled = must(execute(edited.state, env({ kind: "rerollHost", id: npc.id }, "reroll"), { generators }));
    expect(rolled.events[0]?.command.type).toBe("rerollHost");
    expect((rolled.events[0]?.dice ?? []).length).toBeGreaterThan(0);
    expect((rolled.events[0]?.dice ?? []).every((roll) => roll.faces.length > 0)).toBe(true);
    const after = nonActivity(rolled.state)[0];
    if (!after) {
      throw new Error("missing host");
    }
    expect(after.features?.find((feature) => feature.id === eye.id)).toEqual(before.features?.find((feature) => feature.id === eye.id));
    expect(after.features?.find((feature) => feature.id === manner.id)).toEqual(before.features?.find((feature) => feature.id === manner.id));
    expect(named(after.features, "eye_color")).toHaveLength(1);
    // The two unpinned rolls are replaced. Ids may be reused, so identity is the count:
    // one pinned mannerism plus two new rolls, not the old unpinned row still sitting there.
    expect(named(after.features, "mannerism")).toHaveLength(3);
    expect(named(after.features, "mannerism").filter((feature) => feature.value === "taps the table twice")).toHaveLength(1);
    expect(named(after.features, "climate")).toHaveLength(1);
    expect(unpinnedIds.length).toBe(named(before.features, "mannerism").length - 1 + named(before.features, "climate").length);
    expect(canonicalJson(fold(edited.state, rolled.events))).toBe(canonicalJson(rolled.state));
    const rewound = normalizeState(applyInverseHistory(rolled.state, rolled.events, edited.state.version));
    expect(canonicalJson(rewound)).toBe(canonicalJson(edited.state));
    const undone = normalizeState(applyInverseHistory(edited.state, edited.events, pinned.state.version));
    expect(canonicalJson(undone)).toBe(canonicalJson(pinned.state));
  });

  test("the GM can add and remove a feature; a player and the AI cannot", () => {
    const start = initialWorldState("camp", "Test");
    const added = must(execute(start, env({ kind: "addFeature", id: "world", name: "climate", value: "fog", tags: ["climate"] }, "add")));
    const feature = added.state.maps["world"]?.features?.[0];
    expect(feature).toMatchObject({ id: "fea_1", name: "climate", value: "fog", tags: ["climate"], pinned: true });
    expect(feature?.sourceGeneratorId).toBeUndefined();
    const removed = must(execute(added.state, env({ kind: "removeFeature", id: "world", featureId: "fea_1" }, "rm")));
    expect(removed.state.maps["world"]?.features).toBeUndefined();
    expect(canonicalJson(fold(start, [...added.events, ...removed.events]))).toBe(canonicalJson(removed.state));
    const player = execute(start, env({ kind: "addFeature", id: "world", name: "climate", value: "fog" }, "pl", { kind: "player", pcId: "ent_pc" }));
    expect(player.ok).toBe(false);
    if (!player.ok) {
      expect(player.reason).toBe("notPermitted");
    }
    const ai = execute(start, env({ kind: "addFeature", id: "world", name: "climate", value: "fog" }, "ai", { kind: "ai", role: "assistant" }));
    expect(ai.ok).toBe(false);
    if (!ai.ok) {
      expect(ai.reason).toBe("notPermitted");
    }
    expect(start.maps["world"]?.features).toBeUndefined();
  });

  test("a fixed seed gives NPCs and regions the same features, and attribute tables create neither", () => {
    const shipped = loadDir(join(import.meta.dir, "../../content/generators"));
    const run = (cmdId: string) =>
      must(
        execute(initialWorldState("camp", "Test"), env({ kind: "createWorld", generatorId: "world.classic-fantasy", seed: "north" }, cmdId), {
          generators: shipped,
        }),
      );
    const first = run("w1");
    const second = run("w1");
    expect(canonicalJson(first.state)).toBe(canonicalJson(second.state));
    expect(canonicalJson(fold(initialWorldState("camp", "Test"), first.events))).toBe(canonicalJson(first.state));
    const npcs = Object.values(first.state.entities).filter(
      (entity) => entity.kind !== "activity" && (entity.sourceGeneratorId === "npc.villager" || entity.sourceGeneratorId === "npc.wanderer"),
    );
    const regions = Object.values(first.state.maps).filter((map) => map.sourceGeneratorId === "region.province");
    expect(npcs.some((npc) => (npc.kind !== "activity" ? (npc.features?.length ?? 0) > 0 : false))).toBe(true);
    expect(regions.some((map) => (map.features?.length ?? 0) > 0)).toBe(true);
    expect(regions.every((map) => named(map.features, "climate").length <= 1)).toBe(true);
    const createdByAttribute = [
      ...Object.values(first.state.maps).filter((map) => map.sourceGeneratorId?.startsWith("attr.")),
      ...Object.values(first.state.entities).filter((entity) => entity.kind !== "activity" && entity.sourceGeneratorId?.startsWith("attr.")),
    ];
    expect(createdByAttribute).toEqual([]);
    const rewound = normalizeState(applyInverseHistory(first.state, first.events, 0));
    expect(canonicalJson(rewound.maps["world"] ?? {})).toBe(canonicalJson(initialWorldState("camp", "Test").maps["world"] ?? {}));
  });
});
