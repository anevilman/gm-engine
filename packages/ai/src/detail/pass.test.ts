import { describe, expect, test } from "bun:test";
import { canonicalJson, execute, fold, initialWorldState } from "@gm-engine/core";
import type { Command, GameEvent, WorldState } from "@gm-engine/core";
import { createLmStudioPort } from "../ports/lmstudio.ts";
import type { ModelCall, ModelPort, ModelResult } from "../ports/types.ts";
import { detailOrder } from "./order.ts";
import { runDetailItem, type DetailItemStatus } from "./pass.ts";
import { ANCESTOR_TOKEN_BUDGET, ancestorChain, detailMessages, trimAncestors } from "./prompt.ts";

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

function blankName(state: WorldState, id: string): WorldState {
  const map = state.maps[id];
  if (map) {
    const next = { ...map, name: "" };
    delete next.nameFromGm;
    return { ...state, maps: { ...state.maps, [id]: next } };
  }
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    throw new Error(id);
  }
  const next = { ...entity, name: "" };
  delete next.nameFromGm;
  return { ...state, entities: { ...state.entities, [id]: next } };
}

function harness(start: WorldState) {
  let state = start;
  let n = 0;
  const events: GameEvent[] = [];
  return {
    events,
    current: () => state,
    apply(command: Command): { ok: true; state: WorldState } | { ok: false; detail: string } {
      n += 1;
      const applied = execute(state, {
        cmdId: `d${n}`,
        source: "engine",
        actor: { kind: "engine" },
        visibility: "gm",
        command,
      });
      if (!applied.ok) {
        return { ok: false, detail: applied.detail };
      }
      state = applied.state;
      events.push(...applied.events);
      return { ok: true, state };
    },
  };
}

async function detailIds(
  state: WorldState,
  ids: readonly string[],
  port: ModelPort,
  apply: (command: Command) => { ok: true; state: WorldState } | { ok: false; detail: string },
  onProgress?: (status: DetailItemStatus) => void,
): Promise<WorldState> {
  let current = state;
  for (const id of ids) {
    const result = await runDetailItem({ state: current, id, port, apply, ...(onProgress ? { onProgress } : {}) });
    current = result.state;
  }
  return current;
}

function itemId(call: ModelCall): string {
  const user = call.messages.find((message) => message.role === "user")?.content ?? "";
  return /^ {2}id: (\S+)/m.exec(user)?.[1] ?? "";
}

function wants(call: ModelCall, field: "name" | "description"): boolean {
  const properties = call.schema["properties"];
  return Boolean(properties && typeof properties === "object" && field in (properties as object));
}

function ok(json: Record<string, unknown>, attempt = 1): ModelResult {
  return { ok: true, json, model: "fake", attempt };
}

describe("detail pass", () => {
  test("blanks get names, pre-filled names stay, and parents are named before children", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "region", prompt: "open hills" }, "region");
    state = step(
      state,
      { kind: "createMap", parentMapId: "map_region", name: "Downs", mapKind: "settlement", prompt: "market town", description: "" },
      "town",
    );
    state = step(state, { kind: "createMap", parentMapId: "map_town", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill");
    state = blankName(state, "map_region");
    state = blankName(state, "map_mill");
    state = step(state, { kind: "createMap", name: "Temp", mapKind: "site", prompt: "loose stone", generationTags: ["site"] }, "loose");
    state = blankName(state, "map_loose");
    expect(detailOrder(state)).toEqual(["map_region", "map_town", "map_mill", "map_loose"]);

    const seen: string[] = [];
    let childYaml = "";
    let calls = 0;
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        const id = itemId(call);
        seen.push(id);
        if (id === "map_town") {
          expect(wants(call, "name")).toBe(false);
          return ok({ description: "A market on the green." });
        }
        if (id === "map_mill") {
          childYaml = call.messages[1]?.content ?? "";
          return ok({ name: "Mill", description: "A mill by the water." });
        }
        if (id === "map_region") {
          return ok({ name: "Riverlands", description: "Open hills." });
        }
        return ok({ name: "Waystone", description: "A loose stone." });
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, detailOrder(state), port, (command) => box.apply(command));
    expect(seen).toEqual(["map_region", "map_town", "map_mill", "map_loose"]);
    expect(childYaml).toContain("Riverlands");
    expect(resultState.maps["map_region"]?.name).toBe("Riverlands");
    expect(resultState.maps["map_town"]?.name).toBe("Downs");
    expect(resultState.maps["map_town"]?.description).toBe("A market on the green.");
    expect(resultState.maps["map_mill"]?.name).toBe("Mill");
    expect(resultState.maps["map_loose"]?.name).toBe("Waystone");
    expect(calls).toBe(4);
  });

  test("a stat-like description is rejected and retried", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a gate" }, "gate");
    state = blankName(state, "map_gate");
    let calls = 0;
    const snaps: DetailItemStatus[] = [];
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        if (calls === 1) {
          return ok({ name: "Gate", description: "The guard has HP 12." });
        }
        expect(wants(call, "name")).toBe(true);
        return ok({ name: "Gate", description: "A quiet gate." }, 1);
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, ["map_gate"], port, (command) => box.apply(command), (progress) => snaps.push({ ...progress }));
    expect(calls).toBe(2);
    expect(resultState.maps["map_gate"]?.name).toBe("Gate");
    expect(resultState.maps["map_gate"]?.description).toBe("A quiet gate.");
    expect(resultState.maps["map_gate"]?.detailReview?.failures).toEqual([{ attempt: 1, kind: "lint" }]);
    expect(snaps.some((row) => row.error?.includes("HP 12"))).toBe(true);
    expect(snaps[snaps.length - 1]?.error).toBeUndefined();
    expect(snaps[snaps.length - 1]?.running).toBe(false);
  });

  test("a name collision retries once, then leaves the name blank", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Millbrook", mapKind: "settlement" }, "taken");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "another village" }, "new");
    state = blankName(state, "map_new");
    const yamls: string[] = [];
    const port: ModelPort = {
      async complete(call) {
        yamls.push(call.messages[1]?.content ?? "");
        return ok({ name: "millbrook", description: "A second village." });
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, ["map_new"], port, (command) => box.apply(command));
    expect(yamls).toHaveLength(2);
    expect(yamls[1]).toContain("taken_names:");
    expect(yamls[1]).toContain("Millbrook");
    expect(resultState.maps["map_new"]?.name).toBe("");
    expect(resultState.maps["map_new"]?.description).toBe("A second village.");
    expect(resultState.maps["map_new"]?.detailReview?.flag).toBe("nameCollision");
    expect(resultState.maps["map_new"]?.detailReview?.failures?.map((row) => row.kind)).toEqual(["collision", "collision"]);
  });

  test("a collision retry can still take a free name", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Millbrook", mapKind: "settlement" }, "taken");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "another village" }, "new");
    state = blankName(state, "map_new");
    let calls = 0;
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        if (calls === 1) {
          return ok({ name: "Millbrook", description: "A second village." });
        }
        expect(call.messages[1]?.content).toContain("Millbrook");
        return ok({ name: "Oakmill", description: "A second village." });
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, ["map_new"], port, (command) => box.apply(command));
    expect(calls).toBe(2);
    expect(resultState.maps["map_new"]?.name).toBe("Oakmill");
    expect(resultState.maps["map_new"]?.detailReview?.flag).toBeUndefined();
    expect(resultState.maps["map_new"]?.detailReview?.failures).toEqual([{ attempt: 1, kind: "collision" }]);
  });

  test("GM-written and pinned fields are not overwritten and are not sent to the model", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a shrine" }, "shrine");
    state = step(state, { kind: "editMap", mapId: "map_shrine", patch: [{ op: "set", path: ["name"], value: "GM Shrine" }] }, "name");
    state = step(state, { kind: "editMap", mapId: "map_shrine", patch: [{ op: "set", path: ["description"], value: "GM wrote this." }] }, "desc");
    state = step(
      state,
      {
        kind: "spawnEntity",
        from: { freeform: { name: "Keeper", kind: "feature" } as never },
        at: { kind: "map", mapId: "map_shrine" },
        prompt: "tends the shrine",
        description: "Old text.",
      },
      "keeper",
    );
    state = step(state, { kind: "pin", id: "ent_keeper", path: "name" }, "pn");
    state = step(state, { kind: "pin", id: "ent_keeper", path: "description" }, "pd");
    let calls = 0;
    const port: ModelPort = {
      async complete() {
        calls += 1;
        return ok({ name: "Other", description: "Changed." });
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, ["map_shrine", "ent_keeper"], port, (command) => box.apply(command));
    expect(calls).toBe(0);
    expect(resultState.maps["map_shrine"]?.name).toBe("GM Shrine");
    expect(resultState.maps["map_shrine"]?.description).toBe("GM wrote this.");
    expect(resultState.maps["map_shrine"]?.detailReview?.skipped).toEqual(["name", "description"]);
    expect(resultState.entities["ent_keeper"]?.name).toBe("Keeper");
    expect(resultState.entities["ent_keeper"]?.description).toBe("Old text.");
    expect(resultState.entities["ent_keeper"]?.detailReview?.reason).toContain("pinned");
  });

  test("a description may replace existing text", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(
      state,
      { kind: "createMap", parentMapId: "world", name: "Stone", mapKind: "site", prompt: "old walls", description: "Stone walls." },
      "stone",
    );
    let calls = 0;
    const port: ModelPort = {
      async complete() {
        calls += 1;
        return ok({ description: "Brick shed." });
      },
    };
    const box = harness(state);
    const resultState = await detailIds(state, ["map_stone"], port, (command) => box.apply(command));
    expect(calls).toBe(1);
    expect(resultState.maps["map_stone"]?.name).toBe("Stone");
    expect(resultState.maps["map_stone"]?.description).toBe("Brick shed.");
    expect(resultState.maps["map_stone"]?.detailReview?.failures).toBeUndefined();
  });

  test("the same state and the same fake yield the same prose, and replay does not call the port", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "region", prompt: "hills" }, "region");
    state = step(state, { kind: "createMap", parentMapId: "map_region", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill");
    state = blankName(state, "map_region");
    state = blankName(state, "map_mill");
    let calls = 0;
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        const id = itemId(call);
        return ok({ name: id === "map_region" ? "Riverlands" : "Mill", description: `About ${id}.` });
      },
    };
    const once = harness(state);
    const firstState = await detailIds(structuredClone(state), ["map_region", "map_mill"], port, (command) => once.apply(command));
    const after = calls;
    const twice = harness(structuredClone(state));
    const secondState = await detailIds(structuredClone(state), ["map_region", "map_mill"], port, (command) => twice.apply(command));
    expect(secondState.maps["map_region"]?.name).toBe(firstState.maps["map_region"]?.name);
    expect(secondState.maps["map_mill"]?.description).toBe(firstState.maps["map_mill"]?.description);
    const rebuilt = fold(state, once.events);
    expect(canonicalJson(rebuilt)).toBe(canonicalJson(firstState));
    const undone = execute(firstState, { cmdId: "undo", source: "player", actor: { kind: "gm" }, visibility: "all", command: { kind: "undo" } });
    const rewound = execute(firstState, {
      cmdId: "rewind",
      source: "player",
      actor: { kind: "gm" },
      visibility: "all",
      command: { kind: "rewind", toSeq: 0 },
    });
    expect(undone.ok).toBe(true);
    expect(rewound.ok).toBe(true);
    expect(calls).toBe(after + 2);
  });

  test("ancestor prompts are trimmed from the farthest ancestor", () => {
    let state = initialWorldState("camp", "Lands");
    state = step(
      state,
      { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["prompt"], value: `${"w".repeat(7000)}FAR_MARKER` }] },
      "root",
    );
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Near", mapKind: "region", prompt: "NEAR_MARKER" }, "near");
    state = step(state, { kind: "createMap", parentMapId: "map_near", name: "Temp", mapKind: "site", prompt: "the child" }, "child");
    state = blankName(state, "map_child");
    const chain = ancestorChain(state, "map_child");
    expect(chain.map((row) => row.id)).toEqual(["map_near", "world"]);
    const trimmed = trimAncestors(chain, ANCESTOR_TOKEN_BUDGET);
    expect(trimmed.map((row) => row.id)).toEqual(["map_near"]);
    const yaml = detailMessages(state, "map_child")[1]?.content ?? "";
    expect(yaml).toContain("NEAR_MARKER");
    expect(yaml).not.toContain("FAR_MARKER");
    const cut = trimAncestors([{ id: "a", prompt: "ABCDEFGHIJ" }], 1);
    expect(cut[0]?.prompt).toBe("ABCD");
  });

  test("Underworld and Worldspire pass, and id-prefix, equal-id, and blank names are rejected", async () => {
    let state = initialWorldState("camp", "Lands");
    expect(state.maps["world"]?.id).toBe("world");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "below" }, "under");
    state = blankName(state, "map_under");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a spire" }, "spire");
    state = blankName(state, "map_spire");
    const port: ModelPort = {
      async complete(call) {
        const id = itemId(call);
        if (id === "map_under") {
          return ok({ name: "Underworld", description: "Caverns under the hills." });
        }
        return ok({ name: "Worldspire", description: "A spire above the canopy." });
      },
    };
    const box = harness(state);
    const named = await detailIds(state, ["map_under", "map_spire"], port, (command) => box.apply(command));
    expect(named.maps["map_under"]?.name).toBe("Underworld");
    expect(named.maps["map_spire"]?.name).toBe("Worldspire");
    expect(named.maps["map_under"]?.detailReview?.failures).toBeUndefined();

    const cases: { id: string; cmd: string; prompt: string; bad: string; good: string }[] = [
      { id: "map_gate", cmd: "gate", prompt: "a gate", bad: "map_cellar", good: "Quiet Gate" },
      { id: "map_hall", cmd: "hall", prompt: "a hall", bad: "the ent_keeper", good: "Quiet Hall" },
      { id: "map_yard", cmd: "yard", prompt: "a yard", bad: "world", good: "Quiet Yard" },
      { id: "map_court", cmd: "court", prompt: "a court", bad: "   ", good: "Quiet Court" },
    ];
    for (const row of cases) {
      let item = step(initialWorldState("camp", "Lands"), { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: row.prompt }, row.cmd);
      item = blankName(item, row.id);
      const notes: string[] = [];
      let n = 0;
      const itemPort: ModelPort = {
        async complete(call) {
          n += 1;
          notes.push(call.messages[1]?.content ?? "");
          return ok({ name: n === 1 ? row.bad : row.good, description: "A quiet place." });
        },
      };
      const itemBox = harness(item);
      const result = await runDetailItem({
        state: item,
        id: row.id,
        port: itemPort,
        apply: (command) => itemBox.apply(command),
      });
      expect(result.ok).toBe(true);
      expect(n).toBe(2);
      expect(notes[1]).toContain("The name must be a short proper noun, never an id.");
      expect(itemBox.current().maps[row.id]?.name).toBe(row.good);
      expect(itemBox.current().maps[row.id]?.detailReview?.failures).toEqual([{ attempt: 1, kind: "name" }]);
    }
  });

  test("an over-length description is rejected and not truncated", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a wall", description: "Old wall." }, "wall");
    const long = "a".repeat(801);
    let calls = 0;
    const port: ModelPort = {
      async complete() {
        calls += 1;
        if (calls === 1) {
          return ok({ description: long });
        }
        return ok({ description: "Moss on old stone." });
      },
    };
    const box = harness(state);
    const result = await runDetailItem({
      state,
      id: "map_wall",
      port,
      apply: (command) => box.apply(command),
    });
    expect(calls).toBe(2);
    expect(result.ok).toBe(true);
    expect(box.current().maps["map_wall"]?.description).toBe("Moss on old stone.");
    expect(box.current().maps["map_wall"]?.description).not.toBe(long.slice(0, 800));
    expect(box.current().maps["map_wall"]?.detailReview?.failures).toEqual([{ attempt: 1, kind: "invalid" }]);
  });

  test("redetail replaces an AI name and description, and the item's own name is not taken", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill");
    state = blankName(state, "map_mill");
    const box = harness(state);
    let current = state;
    const apply = (command: Command) => {
      const applied = box.apply(command);
      if (applied.ok) {
        current = applied.state;
      }
      return applied;
    };
    const firstPort: ModelPort = {
      async complete() {
        return ok({ name: "Millbrook", description: "First telling." });
      },
    };
    const first = await runDetailItem({ state: current, id: "map_mill", port: firstPort, apply });
    expect(first.ok).toBe(true);
    expect(current.maps["map_mill"]?.name).toBe("Millbrook");
    let redetailYaml = "";
    let calls = 0;
    const secondPort: ModelPort = {
      async complete(call) {
        calls += 1;
        redetailYaml = call.messages[1]?.content ?? "";
        return ok({ name: "Oakmill", description: "Second telling." });
      },
    };
    const second = await runDetailItem({ state: current, id: "map_mill", port: secondPort, apply });
    expect(second.ok).toBe(true);
    expect(calls).toBe(1);
    expect(redetailYaml).not.toContain("Millbrook");
    expect(current.maps["map_mill"]?.name).toBe("Oakmill");
    expect(current.maps["map_mill"]?.description).toBe("Second telling.");
    expect(current.maps["map_mill"]?.detailReview?.flag).toBeUndefined();

    const samePort: ModelPort = {
      async complete(call) {
        calls += 1;
        expect(call.messages[1]?.content ?? "").not.toContain("Oakmill");
        return ok({ name: "Oakmill", description: "Same name, new text." });
      },
    };
    const third = await runDetailItem({ state: current, id: "map_mill", port: samePort, apply });
    expect(third.ok).toBe(true);
    expect(calls).toBe(2);
    expect(current.maps["map_mill"]?.name).toBe("Oakmill");
    expect(current.maps["map_mill"]?.description).toBe("Same name, new text.");
    expect(current.maps["map_mill"]?.detailReview?.failures).toBeUndefined();
  });

  test("one item sends at most four model requests, including the adapter retry", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a gate" }, "gate");
    state = blankName(state, "map_gate");
    const bodies: { temperature?: number; response_format?: { type?: string; json_schema?: { name?: string; strict?: boolean; schema?: { properties?: Record<string, { maxLength?: number; minLength?: number }> } } } }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        if (req.method === "POST") {
          bodies.push((await req.json()) as (typeof bodies)[number]);
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    try {
      const port = createLmStudioPort({
        baseUrl: `http://127.0.0.1:${server.port}`,
        model: "fake-model",
        timeoutMs: 5000,
        maxTokens: 10000,
        apiKey: "lm-studio",
      });
      const box = harness(state);
      const result = await runDetailItem({
        state,
        id: "map_gate",
        port,
        apply: (command) => box.apply(command),
      });
      expect(bodies).toHaveLength(4);
      expect(result.ok).toBe(false);
      expect(box.current().maps["map_gate"]?.name).toBe("");
      expect(box.current().maps["map_gate"]?.description ?? "").not.toBe("not json");
      const body = bodies[0];
      expect(body?.temperature).toBe(0.3);
      expect(body?.response_format?.type).toBe("json_schema");
      expect(body?.response_format?.json_schema?.name).toBe("detail");
      expect(body?.response_format?.json_schema?.strict).toBe(true);
      const properties = body?.response_format?.json_schema?.schema?.properties ?? {};
      expect(Object.keys(properties)).toEqual(["name", "description"]);
      expect(properties["name"]?.minLength).toBe(1);
      expect(properties["name"]?.maxLength).toBe(60);
      expect(properties["description"]?.maxLength).toBe(800);
    } finally {
      server.stop(true);
    }
  });

  test("fold, undo, and rewind do not call the model", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill");
    state = blankName(state, "map_mill");
    let liveCalls = 0;
    const livePort: ModelPort = {
      async complete() {
        liveCalls += 1;
        return ok({ name: "Mill", description: "A mill." });
      },
    };
    const box = harness(state);
    const filled = await detailIds(state, ["map_mill"], livePort, (command) => box.apply(command));
    expect(liveCalls).toBe(1);
    const replayCalls = { n: 0 };
    const replayPort: ModelPort = {
      async complete() {
        replayCalls.n += 1;
        return ok({ name: "Nope", description: "Nope." });
      },
    };
    const rebuilt = fold(state, box.events);
    expect(canonicalJson(rebuilt)).toBe(canonicalJson(filled));
    const undone = execute(filled, { cmdId: "undo", source: "player", actor: { kind: "gm" }, visibility: "all", command: { kind: "undo" } });
    const rewound = execute(filled, {
      cmdId: "rewind",
      source: "player",
      actor: { kind: "gm" },
      visibility: "all",
      command: { kind: "rewind", toSeq: 0 },
    });
    expect(undone.ok).toBe(true);
    expect(rewound.ok).toBe(true);
    expect(replayCalls.n).toBe(0);
    expect(liveCalls).toBe(1);
    expect(replayPort.complete).toBeDefined();
  });
});
