import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { WorldPanel } from "./components/WorldPanel.tsx";
import type { Entity, MapNode, WorldState } from "./model.ts";
import { projectWorldTree, type WorldTreeNode } from "./world-tree.ts";

const notes = { public: "", gm: "" };

function map(partial: MapNode): MapNode {
  return partial;
}

function entity(partial: Entity): Entity {
  return partial;
}

function sample(): WorldState {
  return {
    version: 4,
    campaignId: "c",
    name: "Lands",
    worldMapId: "root",
    maps: {
      root: map({
        id: "root",
        parentMapId: null,
        linkSeq: 0,
        name: "",
        kind: "region",
        prompt: "A familiar land",
        description: "Old roads",
        generationTags: ["world"],
        visibility: "gm",
        sourceGeneratorId: "world.classic-fantasy",
        sourceEntryIndex: 0,
        pendingGenerators: [{ deferred: true, generator: "npc.rumor" }],
        notes,
        effects: [],
      }),
      old: map({ id: "old", parentMapId: null, linkSeq: 9, name: "Starter", kind: "region", notes, effects: [] }),
      region: map({ id: "region", parentMapId: "root", linkSeq: 1, name: "Briar Downs", kind: "region", notes, effects: [] }),
      hamlet: map({ id: "hamlet", parentMapId: "region", linkSeq: 2, name: "Market Cross", kind: "settlement", notes, effects: [] }),
      loose: map({
        id: "loose",
        parentMapId: null,
        linkSeq: 3,
        name: "Leaning Stone",
        kind: "site",
        unplaced: true,
        sourceGeneratorId: "site.waystone",
        sourceEntryIndex: 0,
        notes,
        effects: [],
      }),
      child: map({ id: "child", parentMapId: "loose", linkSeq: 4, name: "Inner", kind: "room", notes, effects: [] }),
    },
    entities: {
      placed: entity({
        id: "placed",
        name: "Edda Moss",
        kind: "npc",
        location: { kind: "map", mapId: "hamlet" },
        notes,
        prompt: "Shop on the green",
        description: "Sells tallow",
        generationTags: ["npc", "villager"],
        visibility: "gm",
        sourceGeneratorId: "npc.villager",
        sourceEntryIndex: 2,
        pins: [],
        controller: { kind: "gm" },
        fields: { ac: 10, hp: { current: 1, temp: 0, max: 1 } },
      }),
      looseEnt: entity({
        id: "looseEnt",
        name: "",
        kind: "feature",
        location: { kind: "map", mapId: "root" },
        notes,
        unplaced: true,
        sourceGeneratorId: "faction.company",
        pins: [],
        controller: { kind: "gm" },
        fields: { ac: 10, hp: { current: 1, temp: 0, max: 1 } },
      }),
      act: entity({
        id: "act",
        name: "Busy",
        kind: "activity",
        location: { kind: "map", mapId: "root" },
        notes,
        pins: [],
        controller: { kind: "gm" },
        fields: { ac: 10, hp: { current: 1, temp: 0, max: 1 } },
      }),
    },
    encounter: null,
    pending: null,
  };
}

describe("world tree", () => {
  test("nests maps, keeps loose results out of the parent, and keeps blank names", () => {
    const tree = projectWorldTree(sample());
    const root = tree.roots[0];
    expect(root?.name).toBe("");
    expect(root?.key).toBe("root");
    const keys = flatten(tree.roots).map((node) => node.key);
    expect(keys).toEqual(["root", "region", "hamlet", "placed", "root:pending:0"]);
    expect(keys).not.toContain("old");
    expect(keys).not.toContain("act");
    expect(keys).not.toContain("looseEnt");
    expect(flatten(tree.loose).map((node) => node.key)).toEqual(["loose", "child", "looseEnt"]);
    expect(flatten(tree.loose).find((node) => node.key === "looseEnt")?.name).toBe("");
    expect(flatten(tree.roots).find((node) => node.key === "root:pending:0")?.name).toBe("deferred npc.rumor");
  });

  test("the panel lists the supplied generators and shows the inspector", () => {
    const html = renderToString(
      <WorldPanel
        world={sample()}
        generators={[{ id: "world.classic-fantasy", label: "Classic fantasy", license: "own" }]}
        labels={{ "world.classic-fantasy": "Classic fantasy" }}
        onCreate={() => {}}
        onLookup={() => {}}
        selectedKey="root"
      />,
    );
    expect(html).toContain("Classic fantasy (own)");
    expect(html).not.toContain("Ruin");
    expect(html).toContain("Create");
    expect(html).toContain("Loose / unplaced");
    expect(html).toContain("(unnamed)");
    expect(html).toContain("(blank)");
    expect(html).toContain("A familiar land");
    expect(html).toContain("deferred npc.rumor");
    expect(html).toContain("Classic fantasy");
    expect(html).toContain("entry 0");
    expect(html).not.toContain("Busy");
    expect(html).not.toContain("Starter");
    const empty = renderToString(
      <WorldPanel world={null} generators={[]} labels={{}} onCreate={() => {}} onLookup={() => {}} />,
    );
    expect(empty).toContain("campaign");
  });
});

function flatten(nodes: WorldTreeNode[]): { key: string; name: string }[] {
  const rows: { key: string; name: string }[] = [];
  for (const node of nodes) {
    rows.push({ key: node.key, name: node.name });
    rows.push(...flatten(node.children));
  }
  return rows;
}
