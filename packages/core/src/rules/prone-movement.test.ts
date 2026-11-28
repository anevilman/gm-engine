import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { withTestActivities } from "../__fixtures__/with-test-activities.ts";
import testMoveChild from "../__fixtures__/activities/test-move-child.activity.ts";
import testShift from "../__fixtures__/activities/test-shift.activity.ts";
import { legalCommands } from "../legal.ts";
import { hasAttribute, isCreature } from "../location.ts";
import { EffectInstanceSchema, initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, Entity, WorldState } from "../types.ts";
import { coreWorldEffects } from "./core/index.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

type Ok = Extract<CommandResult, { ok: true }>;

function must(result: CommandResult): Ok {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function run(state: WorldState, command: Command, cmdId: string): Ok {
  return must(execute(state, env(command, cmdId)));
}

function cf(entity: Entity | undefined): CreatureFields {
  if (!entity || !isCreature(entity)) {
    throw new Error("expected creature");
  }
  return entity.fields;
}

function grid(state: WorldState, cmdId = "pit"): { state: WorldState; mapId: string } {
  const next = run(
    state,
    {
      kind: "createMap",
      parentMapId: "world",
      name: "Pit",
      mapKind: "battlemap",
      grid: { cols: 12, rows: 8, squareFt: 5, blocked: [] },
    },
    cmdId,
  );
  return { state: next.state, mapId: `map_${cmdId}` };
}

function spawn(
  state: WorldState,
  cmdId: string,
  templateId: string,
  mapId: string,
  opts: { x?: number; y?: number; side?: string; name?: string } = {},
): { state: WorldState; id: string } {
  const at =
    opts.x !== undefined && opts.y !== undefined
      ? { kind: "map" as const, mapId, at: { x: opts.x, y: opts.y } }
      : { kind: "map" as const, mapId };
  const next = run(
    state,
    {
      kind: "spawnEntity",
      from: { templateId },
      at,
      ...(opts.name ? { name: opts.name } : {}),
      ...(opts.side ? { side: opts.side } : {}),
    },
    cmdId,
  );
  return { state: next.state, id: `ent_${cmdId}` };
}

function proneFighter(): { state: WorldState; id: string } {
  const made = grid(initialWorldState("camp", "Crawl"));
  const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 0, y: 0, name: "Fighter" });
  const dropped = run(fighter.state, { kind: "startActivity", activity: "drop-prone", actor: fighter.id, targets: [] }, "down");
  expect(hasAttribute(dropped.state.entities[fighter.id]!, "prone")).toBe(true);
  return { state: dropped.state, id: fighter.id };
}

function rejectsProne(state: WorldState, command: Command, cmdId: string): void {
  const before = canonicalJson(state);
  const denied = execute(state, env(command, cmdId));
  expect(denied.ok).toBe(false);
  if (!denied.ok) {
    expect(denied.reason).toBe("invariant");
    expect(denied.detail).toBe("prone");
  }
  expect(canonicalJson(state)).toBe(before);
  expect(state.pending).toBeNull();
}

describe("prone movement", () => {
  test("the prone core rule parses and forbids move-trait activities", () => {
    const rule = coreWorldEffects().find((effect) => effect.slug === "prone");
    expect(EffectInstanceSchema.safeParse(rule).success).toBe(true);
    const forbid = rule?.hooks.find((hook) => hook.kind === "before" && hook.op.op === "forbid");
    expect(forbid).toMatchObject({
      on: "startActivity",
      when: { activityTraits: ["move"], notActivityKinds: ["stand", "crawl"] },
      op: { op: "forbid", reason: "prone" },
    });
  });

  test("a prone creature cannot Stride, Step, or another move activity, and the rejection writes nothing", () => {
    const { state, id } = proneFighter();
    const version = state.version;
    rejectsProne(state, { kind: "startActivity", activity: "stride", actor: id, targets: [], params: { x: 1, y: 0 } }, "stride");
    rejectsProne(state, { kind: "startActivity", activity: "step", actor: id, targets: [], params: { x: 1, y: 0 } }, "step");
    expect(state.version).toBe(version);
    expect(state.entities[id]?.location).toMatchObject({ at: { x: 0, y: 0 } });
    expect(cf(state.entities[id]).actions).toEqual({ left: 2, reaction: true });

    withTestActivities([testShift, testMoveChild], () => {
      rejectsProne(state, { kind: "startActivity", activity: "test-shift", actor: id, targets: [] }, "shift");
      rejectsProne(state, { kind: "startActivity", activity: "test-move-child", actor: id, targets: [] }, "child");
    });
  });

  test("a prone Stride next to an ally does not open a reaction", () => {
    const made = grid(initialWorldState("camp", "Scuttle"));
    const ally = spawn(made.state, "a", "goblin-warrior", made.mapId, { x: 0, y: 0, side: "g", name: "A" });
    const mover = spawn(ally.state, "c", "goblin-warrior", made.mapId, { x: 0, y: 2, side: "g", name: "C" });
    const dropped = run(mover.state, { kind: "startActivity", activity: "drop-prone", actor: mover.id, targets: [] }, "down");
    const before = canonicalJson(dropped.state);
    const denied = execute(
      dropped.state,
      env({ kind: "startActivity", activity: "stride", actor: mover.id, targets: [], params: { x: 0, y: 1 } }, "stride"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.detail).toBe("prone");
    }
    expect(canonicalJson(dropped.state)).toBe(before);
    expect(dropped.state.pending).toBeNull();
  });

  test("Crawl moves 5 feet, spends 1 action, and is rejected when the creature is not prone or the square is farther", () => {
    const made = grid(initialWorldState("camp", "Crawl"));
    const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 0, y: 0 });
    const beforeStand = canonicalJson(fighter.state);
    const standing = execute(
      fighter.state,
      env({ kind: "startActivity", activity: "crawl", actor: fighter.id, targets: [], params: { x: 1, y: 0 } }, "no"),
    );
    expect(standing.ok).toBe(false);
    if (!standing.ok) {
      expect(standing.reason).toBe("invariant");
      expect(standing.detail).toBe("not prone");
    }
    expect(canonicalJson(fighter.state)).toBe(beforeStand);

    const { state, id } = proneFighter();
    const tooFar = execute(
      state,
      env({ kind: "startActivity", activity: "crawl", actor: id, targets: [], params: { x: 0, y: 2 } }, "far"),
    );
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) {
      expect(tooFar.reason).toBe("illegalMove");
    }
    expect(state.entities[id]?.location).toMatchObject({ at: { x: 0, y: 0 } });
    expect(cf(state.entities[id]).actions).toEqual({ left: 2, reaction: true });

    const crawled = run(state, { kind: "startActivity", activity: "crawl", actor: id, targets: [], params: { x: 1, y: 0 } }, "crawl");
    expect(crawled.state.entities[id]?.location).toMatchObject({ at: { x: 1, y: 0 } });
    expect(hasAttribute(crawled.state.entities[id]!, "prone")).toBe(true);
    expect(cf(crawled.state.entities[id]).actions).toEqual({ left: 1, reaction: true });
    const moved = crawled.events.find((event) => event.command.type === "moved");
    expect(moved?.command.payload).toMatchObject({ kind: "moved", mode: "crawl", cost: 5, to: { x: 1, y: 0 } });
    expect(crawled.events.some((event) => event.command.type === "activityStarted")).toBe(false);
  });

  test("a prone creature with Speed 5 cannot Crawl", () => {
    const { state, id } = proneFighter();
    const slowed = run(
      state,
      { kind: "override", inner: { kind: "setField", id, path: "fields.speed", value: 5 } },
      "slow",
    );
    expect(cf(slowed.state.entities[id]).speed).toBe(5);
    expect(hasAttribute(slowed.state.entities[id]!, "prone")).toBe(true);
    const offered = legalCommands(slowed.state, id);
    expect(offered.some((cmd) => cmd.activity === "crawl")).toBe(false);
    expect(offered.some((cmd) => cmd.activity === "stand")).toBe(true);
    const before = canonicalJson(slowed.state);
    const denied = execute(
      slowed.state,
      env({ kind: "startActivity", activity: "crawl", actor: id, targets: [], params: { x: 1, y: 0 } }, "crawl"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("invariant");
      expect(denied.detail).toBe(`${id} Speed is below 10`);
    }
    expect(canonicalJson(slowed.state)).toBe(before);
    expect(slowed.state.entities[id]?.location).toMatchObject({ at: { x: 0, y: 0 } });
    expect(cf(slowed.state.entities[id]).actions).toEqual({ left: 2, reaction: true });
  });

  test("Stand removes prone and Stride is legal again", () => {
    const { state, id } = proneFighter();
    const stood = run(state, { kind: "startActivity", activity: "stand", actor: id, targets: [] }, "up");
    expect(hasAttribute(stood.state.entities[id]!, "prone")).toBe(false);
    const strode = run(
      stood.state,
      { kind: "startActivity", activity: "stride", actor: id, targets: [], params: { x: 2, y: 0 } },
      "stride",
    );
    expect(strode.state.entities[id]?.location).toMatchObject({ at: { x: 2, y: 0 } });
    expect(legalCommands(stood.state, id).some((cmd) => cmd.activity === "stride")).toBe(true);
    expect(legalCommands(stood.state, id).some((cmd) => cmd.activity === "crawl")).toBe(false);
    expect(legalCommands(state, id).some((cmd) => cmd.activity === "crawl")).toBe(true);
    expect(legalCommands(state, id).some((cmd) => cmd.activity === "stride")).toBe(false);
  });

  test("a non-prone creature can use the fixture move activity", () => {
    const made = grid(initialWorldState("camp", "Shift"));
    const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 0, y: 0 });
    withTestActivities([testShift, testMoveChild], () => {
      const shifted = run(fighter.state, { kind: "startActivity", activity: "test-shift", actor: fighter.id, targets: [] }, "shift");
      expect(shifted.ok).toBe(true);
      const child = run(
        fighter.state,
        { kind: "startActivity", activity: "test-move-child", actor: fighter.id, targets: [] },
        "child",
      );
      expect(child.ok).toBe(true);
      expect(child.events.some((event) => event.command.type === "activityStarted")).toBe(true);
    });
  });
});
