import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { execute } from "../execute.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, WorldState } from "../types.ts";
import { hasTag } from "./hooks.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function must(result: CommandResult) {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function world(): WorldState {
  let state = initialWorldState("camp", "Test");
  state = must(
    execute(
      state,
      env({ kind: "spawnEntity", from: { freeform: { name: "Ada", kind: "pc" } }, at: { kind: "map", mapId: "world" } }, "ada"),
    ),
  ).state;
  state = must(
    execute(
      state,
      env({ kind: "spawnEntity", from: { freeform: { name: "Gob", kind: "creature" } }, at: { kind: "map", mapId: "world" } }, "gob"),
    ),
  ).state;
  return state;
}

describe("participation tags", () => {
  test("dead tags come from the world hook and perceivers follow no-perception", () => {
    let state = world();
    state = must(
      execute(
        state,
        env({ kind: "override", inner: { kind: "setField", id: "ent_gob", path: "fields.attributes", value: { dead: true } } }, "die"),
      ),
    ).state;
    expect(hasTag(state, "ent_gob", "no-perception")).toBe(true);
    expect(hasTag(state, "ent_gob", "cannot-act")).toBe(true);
    expect(hasTag(state, "ent_gob", "no-occupancy")).toBe(true);
    expect(hasTag(state, "ent_gob", "out-of-turn-order")).toBe(true);
    expect(hasTag(state, "ent_gob", "out-of-encounter")).toBe(true);
    expect(hasTag(state, "ent_ada", "no-perception")).toBe(false);

    const said = must(execute(state, env({ kind: "say", speaker: "ent_ada", text: "hello" }, "hi")));
    expect(said.events[0]?.perceivers).toContain("ent_ada");
    expect(said.events[0]?.perceivers).not.toContain("ent_gob");

    const rule = said.state.maps["world"]?.effects.find((effect) => effect.slug === "dead");
    if (!rule) {
      throw new Error("missing dead rule");
    }
    rule.hooks = rule.hooks.filter((hook) => hook.kind !== "tag");
    expect(hasTag(said.state, "ent_gob", "no-perception")).toBe(false);
    const again = must(execute(said.state, env({ kind: "say", speaker: "ent_ada", text: "again" }, "hi2")));
    expect(again.events[0]?.perceivers).toContain("ent_gob");
  });

  test("unconscious contributes perception, action, and encounter tags", () => {
    const state = must(
      execute(
        world(),
        env(
          { kind: "override", inner: { kind: "setField", id: "ent_gob", path: "fields.attributes", value: { unconscious: true } } },
          "ko",
        ),
      ),
    ).state;
    expect(hasTag(state, "ent_gob", "no-perception")).toBe(true);
    expect(hasTag(state, "ent_gob", "cannot-act")).toBe(true);
    expect(hasTag(state, "ent_gob", "no-occupancy")).toBe(false);
    expect(hasTag(state, "ent_gob", "out-of-turn-order")).toBe(false);
    expect(hasTag(state, "ent_gob", "out-of-encounter")).toBe(true);
  });
});
