import { describe, expect, test } from "bun:test";
import { initialClient, reduce } from "./reducer.ts";
import type { WireEvent, WorldState } from "./model.ts";

const world = {
  version: 1,
  campaignId: "c",
  name: "T",
  worldMapId: "world",
  maps: {},
  entities: {},
  encounter: null,
  pending: null,
} as WorldState;

function ev(seq: number): WireEvent {
  return {
    seq,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    authority: "player",
    command: { type: "say", payload: { kind: "say", speaker: "gm", text: String(seq) } },
    patches: [],
    inversePatches: [],
    dice: null,
  };
}

describe("client reducer", () => {
  test("events dedupe by seq", () => {
    let state = reduce(initialClient, { type: "opened", id: "c", world, events: [ev(1), ev(2)] });
    state = reduce(state, { type: "events", events: [ev(2), ev(3)] });
    expect(state.events.map((event) => event.seq)).toEqual([1, 2, 3]);
  });

  test("resync replaces the log", () => {
    let state = reduce(initialClient, { type: "opened", id: "c", world, events: [ev(1), ev(2), ev(3)] });
    state = reduce(state, { type: "resync", world: { ...world, version: 1 }, events: [ev(1)] });
    expect(state.events.map((event) => event.seq)).toEqual([1]);
    expect(state.world?.version).toBe(1);
  });
});
