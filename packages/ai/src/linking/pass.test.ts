import { describe, expect, test } from "bun:test";
import { canonicalJson, execute, fold, initialWorldState, seedRng } from "@gm-engine/core";
import type { Command, GameEvent, WorldState } from "@gm-engine/core";
import type { ModelCall, ModelPort, ModelResult } from "../ports/types.ts";
import { placementCandidateIds, trimCandidateIds } from "./candidates.ts";
import { itemView } from "./candidates.ts";
import { placementMessages } from "./prompt.ts";
import { runLinkingPass } from "./pass.ts";

function step(state: WorldState, command: Command, cmdId: string): WorldState {
  const result = execute(state, {
    cmdId,
    source: "engine",
    actor: { kind: "engine" },
    visibility: "gm",
    command,
  });
  if (!result.ok) {
    throw new Error(result.detail);
  }
  return result.state;
}

function markLoose(state: WorldState, id: string, looseTags?: string[]): WorldState {
  const map = state.maps[id];
  if (map) {
    return {
      ...state,
      maps: {
        ...state.maps,
        [id]: { ...map, unplaced: true, parentMapId: null, ...(looseTags ? { looseTags } : {}) },
      },
    };
  }
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    throw new Error(id);
  }
  return {
    ...state,
    entities: {
      ...state.entities,
      [id]: { ...entity, unplaced: true, ...(looseTags ? { looseTags } : {}) },
    },
  };
}

function framework(): WorldState {
  let state = initialWorldState("camp", "Lands");
  state = step(state, { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["prompt"], value: "A familiar land" }] }, "root");
  state = step(
    state,
    { kind: "createMap", parentMapId: "world", name: "Downs", mapKind: "region", generationTags: ["region"], prompt: "open hills" },
    "reg",
  );
  state = step(
    state,
    { kind: "createMap", parentMapId: "world", name: "Gull Rest", mapKind: "settlement", generationTags: ["settlement"], description: "market" },
    "gull",
  );
  state = step(
    state,
    { kind: "editMap", mapId: "map_gull", patch: [{ op: "set", path: ["name"], value: "Pinned Hamlet" }] },
    "pin",
  );
  state = step(
    state,
    { kind: "createMap", parentMapId: "world", name: "Gull Rest", mapKind: "settlement", generationTags: ["settlement"], description: "harbor" },
    "rest",
  );
  state = step(state, { kind: "createMap", name: "Stone", mapKind: "site", generationTags: ["site"], prompt: "old stone" }, "stone");
  state = markLoose(state, "map_stone", ["region"]);
  state = step(
    state,
    {
      kind: "spawnEntity",
      from: { freeform: { name: "Company", kind: "feature" } as never },
      at: { kind: "map", mapId: "world" },
      generationTags: ["faction"],
      prompt: "sells swords",
    },
    "fac",
  );
  state = markLoose(state, "ent_fac", ["region", "settlement"]);
  state = step(
    state,
    {
      kind: "spawnEntity",
      from: { freeform: { name: "Walker", kind: "npc" } as never },
      at: { kind: "map", mapId: "world" },
      generationTags: ["npc"],
      prompt: "wanders",
    },
    "npc",
  );
  state = markLoose(state, "ent_npc", ["settlement", "site"]);
  return state;
}

function enumAt(schema: Record<string, unknown>, path: string[]): string[] {
  let node: unknown = schema;
  for (const key of path) {
    if (!node || typeof node !== "object") {
      return [];
    }
    node = (node as Record<string, unknown>)[key];
  }
  const values = node && typeof node === "object" ? (node as { enum?: unknown }).enum : undefined;
  return Array.isArray(values) ? values.filter((item): item is string => typeof item === "string") : [];
}

function firstLegal(call: ModelCall): { type: string; targetId: string } | undefined {
  const user = call.messages.find((message) => message.role === "user")?.content ?? "";
  const types = enumAt(call.schema, ["properties", "links", "items", "properties", "type"]);
  const blocks = user.split("\n  - ").slice(1);
  for (const type of types) {
    for (const block of blocks) {
      const id = /^id: (\S+)/.exec(block)?.[1];
      const listed = (/types: \[([^\]]*)\]/.exec(block)?.[1] ?? "").split(",").map((item) => item.trim());
      if (id && listed.includes(type)) {
        return { type, targetId: id };
      }
    }
  }
  return undefined;
}

function placingPort(calls: { n: number }): ModelPort {
  return {
    async complete(call): Promise<ModelResult> {
      calls.n += 1;
      if (call.schemaName === "placement") {
        const ids = enumAt(call.schema, ["properties", "parentId"]);
        return { ok: true, json: { parentId: ids[0], reason: "fits the land" }, model: "fake", attempt: 1 };
      }
      const legal = firstLegal(call);
      const links = legal ? [{ ...legal, reason: "belongs there" }] : [];
      return { ok: true, json: { links }, model: "fake", attempt: 1 };
    },
  };
}

describe("linking pass", () => {
  test("a fake port places loose maps, factions, and NPCs and logs links", async () => {
    const start = framework();
    const calls = { n: 0 };
    const events: GameEvent[] = [];
    let live = start;
    let cursor = 0;
    const result = await runLinkingPass({
      state: start,
      port: placingPort(calls),
      apply: (command) => {
        cursor += 1;
        const applied = execute(live, {
          cmdId: `c${cursor}`,
          source: "engine",
          actor: { kind: "engine" },
          visibility: "gm",
          command,
        });
        if (!applied.ok) {
          return { ok: false, detail: applied.detail };
        }
        events.push(...applied.events);
        live = applied.state;
        return { ok: true, state: live };
      },
    });
    expect(result.state.maps["map_stone"]?.unplaced).toBeUndefined();
    expect(result.state.maps["map_stone"]?.parentMapId).toBe("map_reg");
    expect(result.state.maps["map_stone"]?.linkReview).toMatchObject({ reason: "fits the land", model: "fake", attempt: 1 });
    expect(result.state.entities["ent_fac"]?.unplaced).toBeUndefined();
    expect(result.state.entities["ent_npc"]?.unplaced).toBeUndefined();
    const types = result.state.links.map((link) => `${link.sourceId}:${link.type}`);
    expect(types).toContain("ent_fac:parent");
    expect(types).toContain("ent_npc:parent");
    expect(types.some((type) => type.startsWith("ent_fac:territory") || type.startsWith("ent_fac:control") || type.startsWith("ent_fac:rivalry"))).toBe(true);
    expect(types).toContain("ent_npc:home");
    expect(calls.n).toBeGreaterThan(0);
    const folded = fold(start, events);
    expect(canonicalJson(folded)).toBe(canonicalJson(result.state));
    const before = calls.n;
    fold(start, events);
    expect(calls.n).toBe(before);
  });

  test("an invented id is rejected, retried, then a seeded fallback", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Downs", mapKind: "region", generationTags: ["region"] }, "reg");
    state = step(state, { kind: "createMap", name: "Stone", mapKind: "site" }, "stone");
    state = markLoose(state, "map_stone", ["region"]);
    const calls = { n: 0 };
    const port: ModelPort = {
      async complete() {
        calls.n += 1;
        return { ok: true, json: { parentId: "no-such", reason: "invented" }, model: "fake", attempt: 1 };
      },
    };
    let live = state;
    let appliedN = 0;
    const result = await runLinkingPass({
      state,
      port,
      apply: (command) => {
        appliedN += 1;
        const applied = execute(live, {
          cmdId: `f${appliedN}`,
          source: "engine",
          actor: { kind: "engine" },
          visibility: "gm",
          command,
        });
        if (!applied.ok) {
          return { ok: false, detail: applied.detail };
        }
        live = applied.state;
        return { ok: true, state: live };
      },
    });
    expect(calls.n).toBe(2);
    expect(result.state.maps["map_stone"]?.unplaced).toBeUndefined();
    expect(result.state.maps["map_stone"]?.parentMapId).toBe("map_reg");
    expect(result.state.maps["map_stone"]?.linkReview).toMatchObject({ reason: "seeded fallback", fallback: true, attempt: 2 });
  });

  test("as loose tags offer only matching placed maps, and trimming is seeded", () => {
    const state = framework();
    const regions = placementCandidateIds(state, "map_stone", ["region"]);
    expect(regions).toEqual(["map_reg"]);
    const any = placementCandidateIds(state, "map_stone", undefined);
    expect(any).toContain("map_gull");
    expect(any).toContain("world");
    expect(any).not.toContain("map_stone");
    const ids = Array.from({ length: 20 }, (_, index) => `m${String(index).padStart(2, "0")}`);
    const alpha = trimCandidateIds(seedRng("alpha"), ids);
    const again = trimCandidateIds(seedRng("alpha"), ids);
    expect(alpha.ids).toEqual(again.ids);
    expect(alpha.ids).toHaveLength(12);
    const beta = trimCandidateIds(seedRng("beta"), ids);
    expect(beta.ids).toHaveLength(12);
    expect(beta.ids).not.toEqual(alpha.ids);
    const small = trimCandidateIds(seedRng("alpha"), ["b", "a"]);
    expect(small.ids).toEqual(["a", "b"]);
  });

  test("prompts omit generated names and include a GM-set name", () => {
    const state = framework();
    const pinned = itemView(state, "map_gull");
    const generated = itemView(state, "map_rest");
    const stone = itemView(state, "map_stone");
    expect(pinned?.name).toBe("Pinned Hamlet");
    expect(generated?.name).toBeUndefined();
    expect(stone?.name).toBeUndefined();
    const yaml = placementMessages(state, stone ?? { id: "map_stone", kind: "map", tags: [] }, [pinned, generated].filter((item) => item !== undefined))[1]?.content ?? "";
    expect(yaml).toContain("Pinned Hamlet");
    expect(yaml).not.toContain("Gull Rest");
    expect(yaml).toContain("A familiar land");
    expect(yaml).not.toContain("Company");
  });

  test("the same seed and the same fake yield the same parents", async () => {
    let state = initialWorldState("camp", "Lands");
    for (let index = 0; index < 14; index += 1) {
      const id = `r${String(index).padStart(2, "0")}`;
      state = step(
        state,
        { kind: "createMap", parentMapId: "world", name: "Region", mapKind: "region", generationTags: ["region"] },
        id,
      );
    }
    state = step(state, { kind: "createMap", name: "Loose", mapKind: "site" }, "loose");
    state = markLoose(state, "map_loose", ["region"]);
    state = { ...state, rng: seedRng("link-seed") };
    const once = await runLinkingPass({
      state: structuredClone(state),
      port: placingPort({ n: 0 }),
      apply: (command) => applyOn(state, command),
    });
    const twice = await runLinkingPass({
      state: structuredClone(state),
      port: placingPort({ n: 0 }),
      apply: (command) => applyOn(state, command),
    });
    expect(once.state.maps["map_loose"]?.parentMapId).toBe(twice.state.maps["map_loose"]?.parentMapId);
    expect(once.state.links).toEqual(twice.state.links);
  });
});

function applyOn(start: WorldState, command: Command): { ok: true; state: WorldState } | { ok: false; detail: string } {
  const applied = execute(start, {
    cmdId: command.kind === "moveMap" ? "mv" : "lnk",
    source: "engine",
    actor: { kind: "engine" },
    visibility: "gm",
    command,
  });
  if (!applied.ok) {
    return { ok: false, detail: applied.detail };
  }
  return { ok: true, state: applied.state };
}
