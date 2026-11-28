import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { App } from "./App.tsx";
import { Drawers } from "./components/Drawers.tsx";
import { initialClient } from "./reducer.ts";
import type { MapNode, WorldState } from "./model.ts";

function place(id: string, name: string, parentMapId: string | null, linkSeq: number): MapNode {
  return { id, parentMapId, linkSeq, name, kind: "site", notes: { public: "", gm: "" }, effects: [] };
}

describe("ui smoke", () => {
  test("renders the shell", () => {
    const html = renderToString(<App />);
    expect(html).toContain("Campaign");
    expect(html).toContain("Undo");
  });

  test("renders a fixture campaign", () => {
    const world: WorldState = {
      version: 1,
      campaignId: "c",
      name: "Two",
      worldMapId: "world",
      maps: { world: { id: "world", parentMapId: null, linkSeq: 0, name: "World", kind: "region", notes: { public: "", gm: "" }, effects: [] } },
      entities: {
        ent_a: {
          id: "ent_a",
          name: "A",
          kind: "creature",
          location: { kind: "map", mapId: "world" },
          notes: { public: "", gm: "" },
          pins: [],
          controller: { kind: "gm" },
          fields: { ac: 16, hp: { current: 6, temp: 0, max: 6 }, side: "a" },
        },
      },
      encounter: null,
      pending: null,
    };
    const html = renderToString(
      <App
        initial={{
          ...initialClient,
          campaignId: "c",
          world,
          campaigns: [{ id: "c", name: "Two" }],
        }}
      />,
    );
    expect(html).toContain("A");
    expect(html).toContain("PARTY");
  });

  test("map drawer walks worldMapId in create order", () => {
    const notes = { public: "", gm: "" };
    const world: WorldState = {
      version: 1,
      campaignId: "c",
      name: "Tree",
      worldMapId: "root",
      maps: {
        root: { id: "root", parentMapId: null, linkSeq: 0, name: "Root", kind: "region", notes, effects: [] },
        map_z: place("map_z", "Zed", "root", 1),
        map_a: place("map_a", "Amy", "root", 2),
        loose: { id: "loose", parentMapId: null, linkSeq: 3, name: "Loose", kind: "region", notes, effects: [] },
      },
      entities: {},
      encounter: null,
      pending: null,
    };
    const html = renderToString(
      <Drawers drawer="maps" world={world} events={[]} notice="" playerId="local" onClose={() => {}} onPlayerId={() => {}} onCommand={() => {}} onRewind={() => {}} />,
    );
    const root = html.indexOf("Root");
    const zed = html.indexOf("Zed");
    const amy = html.indexOf("Amy");
    const loose = html.indexOf("Loose");
    expect(root).toBeGreaterThan(-1);
    expect(root).toBeLessThan(zed);
    expect(zed).toBeLessThan(amy);
    expect(amy).toBeLessThan(loose);
    expect(html).toContain("Set as world");
    expect(html).toContain("Reveal");
  });
});
