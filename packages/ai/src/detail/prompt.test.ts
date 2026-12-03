import { describe, expect, test } from "bun:test";
import { execute, initialWorldState } from "@gm-engine/core";
import type { Command, WorldState } from "@gm-engine/core";
import type { ModelCall, ModelPort } from "../ports/types.ts";
import { runDetailItem } from "./pass.ts";
import {
  ANCESTOR_TOKEN_BUDGET,
  CHARS_PER_TOKEN,
  DETAIL_DESCRIPTION_MAX,
  DETAIL_NAME_MAX,
  DETAIL_SYSTEM,
  SIBLING_TOKEN_BUDGET,
  TAKEN_NAMES_LIMIT,
  detailMessages,
  detailSchema,
  takenNames,
  trimAncestors,
} from "./prompt.ts";

/**
 * Bradley's detail system prompt, copied from
 * gm-engine-logs/detail-prompts/01-map_m12-world_g0.json.
 * The test embeds it. It does not read that file.
 */
const BRADLEY_SYSTEM = [
  "You name and describe one place or creature in a fantasy world for a game master.",
  "Return JSON with exactly these fields:",
  '- "name": a proper name for the item (1 to 4 words), like "Millrace Hollow" or "Edda Vane". Never an id, never text containing "map_" or "ent_".',
  '- "description": 2 to 4 sentences, under 500 characters. If the item already has a description, keep its meaning and build on it; do not contradict it.',
  "Use the item's prompt as the core idea, and ancestors and links only as background.",
  "Do not reuse any name listed under taken_names.",
  "No game statistics: no HP, AC, DCs, damage, levels, or dice.",
].join("\n");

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
  if (!map) {
    throw new Error(id);
  }
  const next = { ...map, name: "" };
  delete next.nameFromGm;
  return { ...state, maps: { ...state.maps, [id]: next } };
}

function userOf(state: WorldState, id: string, budget = ANCESTOR_TOKEN_BUDGET, siblingBudget?: number): string {
  return detailMessages(state, id, budget, siblingBudget === undefined ? {} : { siblingBudget })[1]?.content ?? "";
}

describe("detail prompt", () => {
  test("features are one line each on every detail call, and ancestors' features stay out", () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["prompt"], value: "old roads" }] }, "root");
    state = step(
      state,
      { kind: "createMap", parentMapId: "world", name: "Downs", mapKind: "region", prompt: "open hills" },
      "region",
    );
    state = step(state, { kind: "createMap", parentMapId: "map_region", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill");
    state = blankName(state, "map_mill");
    const bare = userOf(state, "map_mill");
    expect(bare).not.toContain("features:");
    const region = state.maps["map_region"];
    const mill = state.maps["map_mill"];
    if (!region || !mill) {
      throw new Error("missing maps");
    }
    state = {
      ...state,
      maps: {
        ...state.maps,
        map_region: {
          ...region,
          features: [{ id: "fea_1", name: "climate", value: "peat smoke", tags: ["climate"] }],
        },
        map_mill: {
          ...mill,
          features: [
            { id: "fea_2", name: "eye_color", value: "grey", tags: ["appearance", "visual"] },
            { id: "fea_3", name: "Mannerism", value: "clips his sentences", tags: ["speech", "conversation"] },
          ],
          detailReview: { reason: "detail pass" },
        },
      },
    };
    const first = detailMessages(state, "map_mill");
    const again = detailMessages(state, "map_mill");
    expect(first[0]?.content).toBe(DETAIL_SYSTEM);
    expect(again[0]?.content).toBe(DETAIL_SYSTEM);
    const text = first[1]?.content ?? "";
    expect(again[1]?.content).toBe(text);
    expect(text.indexOf("item:")).toBeLessThan(text.indexOf("features:"));
    expect(text.indexOf("features:")).toBeLessThan(text.indexOf("ancestors:"));
    expect(text).toContain("  - eye_color: grey [appearance, visual]");
    expect(text).toContain("  - Mannerism: clips his sentences [speech, conversation]");
    expect(text).not.toContain("peat smoke");
    expect(text).not.toContain("climate:");
  });

  test("the system prompt matches the code constant and Bradley's payload text", () => {
    expect(DETAIL_SYSTEM).toBe(BRADLEY_SYSTEM);
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a stone" }, "stone");
    const messages = detailMessages(state, "map_stone");
    expect(messages[0]).toEqual({ role: "system", content: BRADLEY_SYSTEM });
    expect(messages[1]?.role).toBe("user");
  });

  test("item fields stay in order, empty fields are omitted, ancestors nest outermost first, and there is no links section", () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["prompt"], value: "old roads" }] }, "root");
    state = step(
      state,
      {
        kind: "createMap",
        parentMapId: "world",
        name: "Downs",
        mapKind: "region",
        prompt: "open hills",
        description: "Chalk hills.",
      },
      "region",
    );
    state = step(
      state,
      { kind: "createMap", parentMapId: "map_region", name: "Market", mapKind: "settlement", prompt: "a market" },
      "town",
    );
    state = step(
      state,
      { kind: "createMap", parentMapId: "map_town", name: "Temp", mapKind: "site", prompt: "a mill", generationTags: ["site"] },
      "mill",
    );
    state = blankName(state, "map_mill");
    state = {
      ...state,
      links: [{ id: "lnk1", sourceId: "ent_missing", type: "home", targetId: "map_region", reason: "SECRET_LINK_REASON" }],
    };

    const yaml = userOf(state, "map_mill");
    expect(yaml).toBe(
      [
        "item:",
        "  id: map_mill",
        "  kind: site",
        "  tags: [site]",
        "  prompt: a mill",
        "ancestors:",
        "  - id: world",
        "    name: World",
        "    prompt: old roads",
        "    children:",
        "      - id: map_region",
        "        name: Downs",
        "        description: Chalk hills.",
        "        prompt: open hills",
        "        children:",
        "          - id: map_town",
        "            name: Market",
        "            prompt: a market",
        "taken_names:",
        "  - Market",
        "  - Downs",
        "  - World",
        "",
      ].join("\n"),
    );
    expect(yaml.endsWith("\n")).toBe(true);
    expect(yaml.endsWith("\n\n")).toBe(false);
    expect(yaml).not.toContain("links:");
    expect(yaml).not.toContain("SECRET_LINK_REASON");

    const item = yaml.slice(0, yaml.indexOf("ancestors:"));
    expect(item.indexOf("id:")).toBeLessThan(item.indexOf("kind:"));
    expect(item.indexOf("kind:")).toBeLessThan(item.indexOf("tags:"));
    expect(item.indexOf("tags:")).toBeLessThan(item.indexOf("prompt:"));
    expect(item).not.toContain("description:");
    expect(item).not.toContain("name:");

    let bare = initialWorldState("camp", "Lands");
    bare = blankName(bare, "world");
    bare = step(bare, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a stone" }, "bare");
    bare = blankName(bare, "map_bare");
    const emptyNames = userOf(bare, "map_bare");
    expect(emptyNames).not.toContain("taken_names:");
    expect(emptyNames).not.toContain("siblings:");
    expect(emptyNames).not.toContain("links:");
    expect(emptyNames).toContain("id: map_bare");
    expect(emptyNames).toContain("kind: site");
    expect(emptyNames).toContain("prompt: a stone");
    const bareItem = emptyNames.slice(0, emptyNames.indexOf("ancestors:"));
    expect(bareItem).not.toContain("tags:");
    expect(bareItem).not.toContain("description:");
    expect(emptyNames.endsWith("\n")).toBe(true);
  });

  test("siblings are detailed records only, in order, and later ones drop first at the budget", () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "the item" }, "item");
    state = blankName(state, "map_item");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "FirstUndetailed", mapKind: "site", prompt: "no record" }, "bare");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Oak", mapKind: "site", prompt: "oak stand", description: "Short oak." }, "oak");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Ash", mapKind: "site", prompt: "ash stand", description: "Short ash." }, "ash");
    state = step(state, { kind: "fillDetails", id: "map_oak", description: "An oak stand beside the road.", reason: "detail pass" }, "filloak");
    state = step(state, { kind: "fillDetails", id: "map_ash", description: "An ash stand beside the road.", reason: "detail pass" }, "fillash");

    const yaml = userOf(state, "map_item");
    const siblings = yaml.slice(yaml.indexOf("siblings:"), yaml.indexOf("taken_names:"));
    expect(siblings).toContain("id: map_oak");
    expect(siblings).toContain("id: map_ash");
    expect(siblings.indexOf("id: map_oak")).toBeLessThan(siblings.indexOf("id: map_ash"));
    expect(siblings).not.toContain("map_bare");
    expect(siblings).not.toContain("map_item");
    expect(siblings).not.toContain("FirstUndetailed");
    const taken = yaml.slice(yaml.indexOf("taken_names:"));
    expect(taken.indexOf("FirstUndetailed")).toBeLessThan(taken.indexOf("Oak"));
    expect(taken.indexOf("Oak")).toBeLessThan(taken.indexOf("Ash"));
    expect(taken).not.toContain("Temp");

    const long = "x".repeat(SIBLING_TOKEN_BUDGET * CHARS_PER_TOKEN);
    const oak = state.maps["map_oak"];
    const ash = state.maps["map_ash"];
    if (!oak || !ash) {
      throw new Error("missing sibling");
    }
    state = {
      ...state,
      maps: {
        ...state.maps,
        map_oak: { ...oak, description: long },
        map_ash: { ...ash, description: long },
      },
    };
    const tight = userOf(state, "map_item", ANCESTOR_TOKEN_BUDGET, 10);
    const tightSiblings = tight.slice(tight.indexOf("siblings:"), tight.includes("taken_names:") ? tight.indexOf("taken_names:") : tight.length);
    expect(tightSiblings).toContain("id: map_oak");
    expect(tightSiblings).not.toContain("map_ash");
    expect(tightSiblings).not.toContain("map_bare");
    expect(tight.endsWith("\n")).toBe(true);
  });

  test("taken_names is capped, siblings first, and ancestor prompts drop the farthest first", () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "the item" }, "item");
    state = blankName(state, "map_item");
    const siblingNames: string[] = [];
    for (let i = 0; i < TAKEN_NAMES_LIMIT + 5; i += 1) {
      const name = `S${String(i).padStart(3, "0")}`;
      siblingNames.push(name);
      state = step(
        state,
        { kind: "createMap", parentMapId: "world", name, mapKind: "site" },
        `s${i}`,
      );
    }
    const names = takenNames(state, "map_item");
    expect(names).toHaveLength(TAKEN_NAMES_LIMIT);
    expect(names[0]).toBe("S000");
    expect(names[TAKEN_NAMES_LIMIT - 1]).toBe(`S${String(TAKEN_NAMES_LIMIT - 1).padStart(3, "0")}`);
    expect(names).not.toContain(`S${String(TAKEN_NAMES_LIMIT).padStart(3, "0")}`);
    expect(names).not.toContain("World");
    expect(names).not.toContain("Temp");
    const withExtra = takenNames(state, "map_item", ["ExtraName"]);
    expect(withExtra).toHaveLength(TAKEN_NAMES_LIMIT);
    expect(withExtra[0]).toBe("S000");
    expect(withExtra[withExtra.length - 1]).toBe("ExtraName");
    const yaml = userOf(state, "map_item");
    expect(yaml).toContain("taken_names:");
    expect(yaml.endsWith("\n")).toBe(true);

    let deep = initialWorldState("camp", "Lands");
    deep = step(
      deep,
      { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["prompt"], value: `${"w".repeat(400)}FAR_MARKER` }] },
      "root",
    );
    deep = step(deep, { kind: "createMap", parentMapId: "world", name: "Near", mapKind: "region", prompt: "NEAR_MARK" }, "near");
    deep = step(deep, { kind: "createMap", parentMapId: "map_near", name: "Temp", mapKind: "site", prompt: "the child" }, "child");
    deep = blankName(deep, "map_child");
    const trimmed = userOf(deep, "map_child", 3);
    expect(trimmed).toContain("NEAR_MARK");
    expect(trimmed).not.toContain("FAR_MARKER");
    const chain = trimAncestors(
      [
        { id: "near", prompt: "NEAR_MARK" },
        { id: "far", prompt: "FAR_MARKER" },
      ],
      3,
    );
    expect(chain.map((row) => row.id)).toEqual(["near"]);
  });

  test("the detail request is temperature 0.3 and strict json schema detail, name then description", async () => {
    let state = initialWorldState("camp", "Lands");
    state = step(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a gate" }, "gate");
    state = blankName(state, "map_gate");
    const schema = detailSchema({ name: true, description: true });
    expect(schema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["name", "description"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: DETAIL_NAME_MAX },
        description: { type: "string", minLength: 1, maxLength: DETAIL_DESCRIPTION_MAX },
      },
    });
    expect(Object.keys(schema["properties"] as object)).toEqual(["name", "description"]);
    expect(DETAIL_NAME_MAX).toBe(60);
    expect(DETAIL_DESCRIPTION_MAX).toBe(800);
    const descriptionOnly = detailSchema({ name: false, description: true });
    expect(Object.keys(descriptionOnly["properties"] as object)).toEqual(["description"]);

    let seen: ModelCall | undefined;
    const port: ModelPort = {
      async complete(call) {
        seen = call;
        return { ok: true, json: { name: "Gate", description: "A quiet gate." }, model: "fake", attempt: 1 };
      },
    };
    let current = state;
    const applied = await runDetailItem({
      state,
      id: "map_gate",
      port,
      apply(command) {
        const result = execute(current, {
          cmdId: "fill",
          source: "engine",
          actor: { kind: "engine" },
          visibility: "gm",
          command,
        });
        if (!result.ok) {
          return { ok: false, detail: result.detail };
        }
        current = result.state;
        return { ok: true, state: result.state };
      },
    });
    expect(applied.ok).toBe(true);
    expect(seen?.temperature).toBe(0.3);
    expect(seen?.schemaName).toBe("detail");
    expect(seen?.schema).toEqual(schema);
    expect(seen?.messages[0]?.content).toBe(BRADLEY_SYSTEM);
    expect(seen?.messages[1]?.content.endsWith("\n")).toBe(true);
  });
});
