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
    expect(html).toContain("Link");
    const empty = renderToString(
      <WorldPanel world={null} generators={[]} labels={{}} onCreate={() => {}} onLookup={() => {}} />,
    );
    expect(empty).toContain("campaign");
  });

  test("the tree and inspector show placement reasons, links, fallback, and noCandidate", () => {
    const world = sample();
    const loose = world.maps["loose"];
    if (loose) {
      loose.linkReview = { reason: "no candidate", flag: "noCandidate" };
    }
    const hamlet = world.maps["hamlet"];
    if (hamlet) {
      hamlet.linkReview = {
        reason: "seeded fallback",
        fallback: true,
        failures: [
          { attempt: 1, kind: "timeout" },
          { attempt: 2, kind: "invalid" },
        ],
      };
    }
    world.links = [
      { id: "link_1", sourceId: "placed", type: "home", targetId: "hamlet", reason: "lives on the green" },
    ];
    const tree = projectWorldTree(world);
    const looseNode = flatten(tree.loose).find((node) => node.key === "loose");
    expect(looseNode?.flags).toEqual(["loose", "noCandidate"]);
    expect(looseNode?.detail).toContain("no candidate");
    const hamletNode = flatten(tree.roots).find((node) => node.key === "hamlet");
    expect(hamletNode?.flags).toEqual(["fallback"]);
    expect(hamletNode?.detail).toContain("seeded fallback");
    expect(hamletNode?.detail).toContain("1 timeout");
    const placed = flatten(tree.roots).find((node) => node.key === "placed");
    expect(placed?.detail).toContain("home hamlet: lives on the green");
    const html = renderToString(
      <WorldPanel
        world={world}
        generators={[]}
        labels={{}}
        onCreate={() => {}}
        onLookup={() => {}}
        onLink={() => {}}
        linking={{ running: true, done: 1, total: 3, error: "timeout: request timed out" }}
        selectedKey="placed"
      />,
    );
    expect(html).toContain("Linking 1 of 3");
    expect(html).toContain("timeout: request timed out");
    expect(html).toContain("[loose, noCandidate]");
    expect(html).toContain("no candidate");
    expect(html).toContain("[fallback]");
    expect(html).toContain("seeded fallback");
    expect(html).toContain("1 timeout, 2 invalid");
    expect(html).toContain("home → hamlet");
    expect(html).toContain("lives on the green");
  });
});

function flatten(nodes: WorldTreeNode[]): { key: string; name: string; flags?: string[]; detail?: string }[] {
  const rows: { key: string; name: string; flags?: string[]; detail?: string }[] = [];
  for (const node of nodes) {
    rows.push({ key: node.key, name: node.name, ...(node.flags ? { flags: node.flags } : {}), ...(node.detail ? { detail: node.detail } : {}) });
    rows.push(...flatten(node.children));
  }
  return rows;
}
