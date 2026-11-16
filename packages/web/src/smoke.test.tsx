import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { App } from "./App.tsx";
import { initialClient } from "./reducer.ts";
import type { WorldState } from "./model.ts";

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
      maps: { world: { id: "world", parentId: null, name: "World", kind: "region", notes: { public: "", gm: "" }, effects: [] } },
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
});
