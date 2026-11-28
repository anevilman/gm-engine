import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { withTestActivities } from "../__fixtures__/with-test-activities.ts";
import { execute } from "../execute.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, Entity, WorldState } from "../types.ts";
import { hasAttribute } from "../location.ts";
import { defineActivity } from "./activity-def.ts";
import { seedRng } from "./rng.ts";
import { findSeed } from "./scripted-seed.ts";
import { savingThrow } from "./step-builders.ts";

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

function cf(entity: Entity | undefined): CreatureFields {
  if (!entity || entity.kind === "item" || entity.kind === "feature" || entity.kind === "activity") {
    throw new Error("expected creature");
  }
  return entity.fields;
}

function run(state: WorldState, command: Command, cmdId: string): Ok {
  return must(execute(state, env(command, cmdId)));
}

function outputOn(events: Ok["events"], key: string): Record<string, unknown> | undefined {
  for (const event of events) {
    for (const patch of event.patches) {
      if (patch.op === "set" && patch.path.includes(key) && patch.value && typeof patch.value === "object") {
        return patch.value as Record<string, unknown>;
      }
    }
  }
  return undefined;
}

function formulas(result: Ok): string[] {
  const out: string[] = [];
  for (const event of result.events) {
    for (const die of event.dice ?? []) {
      out.push(die.formula);
    }
  }
  return out;
}

function damageRows(result: Ok): { type?: string; applied: number }[] {
  const rows: { type?: string; applied: number }[] = [];
  for (const event of result.events) {
    if (event.command.type !== "damageDealt") {
      continue;
    }
    const payload = event.command.payload as { type?: string; output?: { applied?: number } };
    rows.push({ type: payload.type, applied: payload.output?.applied ?? -1 });
  }
  return rows;
}

function fresh(): WorldState {
  return initialWorldState("camp", "M4");
}

function grid(state: WorldState, cmdId = "pit"): { state: WorldState; mapId: string } {
  const next = run(
    state,
    {
      kind: "createMap",
      parentMapId: "world",
      name: "Pit",
      mapKind: "battlemap",
      grid: { cols: 80, rows: 8, squareFt: 5, blocked: [] },
    },
    cmdId,
  );
  return { state: next.state, mapId: `map_${cmdId}` };
}

function spawn(
  state: WorldState,
  cmdId: string,
  mapId: string,
  opts: { x?: number; y?: number; name?: string; side?: string } = {},
): { state: WorldState; id: string } {
  const at =
    opts.x !== undefined && opts.y !== undefined
      ? { kind: "map" as const, mapId, at: { x: opts.x, y: opts.y } }
      : { kind: "map" as const, mapId };
  const next = run(
    state,
    {
      kind: "spawnEntity",
      from: { templateId: "goblin-warrior" },
      at,
      ...(opts.name ? { name: opts.name } : {}),
      ...(opts.side ? { side: opts.side } : {}),
    },
    cmdId,
  );
  return { state: next.state, id: `ent_${cmdId}` };
}

function strike(state: WorldState, actor: string, target: string, weapon: string, cmdId: string): Ok {
  return run(
    state,
    { kind: "startActivity", activity: "strike", actor, targets: [target], params: { weapon } },
    cmdId,
  );
}

function seed(state: WorldState, sequence: { sides: number; face: number }[]): WorldState {
  return { ...state, rng: seedRng(findSeed(sequence)) };
}

describe("M4 goblin warrior", () => {
  test("map-agile-second-attack", () => {
    let state = fresh();
    const a = spawn(state, "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    state = seed(b.state, [
      { sides: 20, face: 10 },
      { sides: 6, face: 1 },
      { sides: 20, face: 10 },
    ]);
    const first = strike(state, a.id, b.id, "dogslicer", "hit1");
    expect(outputOn(first.events, "attackRoll")).toMatchObject({ total: 17, dc: 16, degree: "success" });
    expect(formulas(first)).toContain("1d20+7");
    expect(outputOn(first.events, "attackRoll")?.["modifiers"]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "finesse" })]),
    );
    expect(outputOn(first.events, "attackRoll")?.["modifiers"]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty" })]),
    );
    expect(cf(first.state.entities[b.id]).hp.current).toBe(5);
    expect(cf(first.state.entities[a.id]).attacksThisTurn).toBe(1);

    const second = strike(first.state, a.id, b.id, "dogslicer", "hit2");
    expect(outputOn(second.events, "attackRoll")).toMatchObject({ total: 13, dc: 16, degree: "failure" });
    expect(outputOn(second.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", type: "untyped", value: -4 })]),
    );
    expect(formulas(second)).toContain("1d20+3");
    expect(second.events.some((event) => event.command.type === "damageDealt")).toBe(false);
    expect(cf(second.state.entities[a.id]).attacksThisTurn).toBe(2);
    expect(cf(second.state.entities[b.id]).hp.current).toBe(5);

    const reset = run(second.state, { kind: "startActivity", activity: "start-turn", actor: a.id, targets: [] }, "reset");
    expect(cf(reset.state.entities[a.id]).attacksThisTurn).toBe(0);
    expect(cf(reset.state.entities[a.id]).actions).toEqual({ left: 3, reaction: true });
  });

  test("map-third-attack", () => {
    let state = fresh();
    const a = spawn(state, "a", "world");
    const b = spawn(a.state, "b", "world");
    state = seed(b.state, [
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
    ]);
    const first = strike(state, a.id, b.id, "dogslicer", "t1");
    const second = strike(first.state, a.id, b.id, "dogslicer", "t2");
    const third = strike(second.state, a.id, b.id, "dogslicer", "t3");
    expect(outputOn(first.events, "attackRoll")).toMatchObject({ total: 22, degree: "success" });
    expect(outputOn(second.events, "attackRoll")).toMatchObject({ total: 18, degree: "success" });
    expect(outputOn(second.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -4 })]),
    );
    expect(outputOn(third.events, "attackRoll")).toMatchObject({ total: 14, dc: 16, degree: "failure" });
    expect(outputOn(third.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -8 })]),
    );
    expect(third.events.some((event) => event.command.type === "damageDealt")).toBe(false);

    const bow = spawn(fresh(), "bow", "world");
    const foe = spawn(bow.state, "foe", "world");
    const seeded = seed(foe.state, [
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
    ]);
    const b1 = strike(seeded, bow.id, foe.id, "shortbow", "b1");
    const b2 = strike(b1.state, bow.id, foe.id, "shortbow", "b2");
    const b3 = strike(b2.state, bow.id, foe.id, "shortbow", "b3");
    expect(outputOn(b2.events, "attackRoll")).toMatchObject({ total: 17, degree: "success" });
    expect(outputOn(b2.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -5 })]),
    );
    expect(outputOn(b3.events, "attackRoll")).toMatchObject({ total: 12, degree: "failure" });
    expect(outputOn(b3.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -10 })]),
    );
  });

  test("backstabber-off-guard", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const marked = run(
      b.state,
      {
        kind: "override",
        inner: { kind: "setField", id: b.id, path: "fields.attributes", value: { "off-guard": true } },
      },
      "mark",
    );
    const state = seed(marked.state, [
      { sides: 20, face: 8 },
      { sides: 6, face: 3 },
    ]);
    const hit = strike(state, a.id, b.id, "dogslicer", "stab");
    expect(outputOn(hit.events, "attackRoll")).toMatchObject({ total: 15, dc: 14, degree: "success" });
    expect(damageRows(hit)).toEqual([
      { type: "slashing", applied: 3 },
      { type: "precision", applied: 1 },
    ]);
    expect(cf(hit.state.entities[b.id]).hp.current).toBe(2);

    const plain = spawn(fresh(), "p", "world");
    const q = spawn(plain.state, "q", "world");
    const miss = strike(seed(q.state, [{ sides: 20, face: 8 }]), plain.id, q.id, "dogslicer", "nostab");
    expect(outputOn(miss.events, "attackRoll")).toMatchObject({ total: 15, dc: 16, degree: "failure" });
    expect(miss.events.some((event) => event.command.type === "damageDealt")).toBe(false);
  });

  test("deadly-d10-crit", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const state = seed(b.state, [
      { sides: 20, face: 20 },
      { sides: 6, face: 4 },
      { sides: 10, face: 7 },
    ]);
    const crit = strike(state, a.id, b.id, "shortbow", "crit");
    expect(outputOn(crit.events, "attackRoll")).toMatchObject({ degree: "critSuccess", total: 27 });
    expect(outputOn(crit.events, "rollDamage")).toMatchObject({ total: 8 });
    expect(outputOn(crit.events, "deadly")).toMatchObject({ total: 7 });
    expect(damageRows(crit)).toEqual([{ type: "piercing", applied: 15 }]);
    expect(cf(crit.state.entities[b.id]).hp.current).toBe(0);
    expect(hasAttribute(crit.state.entities[b.id]!, "dead")).toBe(true);
  });

  test("range-increment-penalty", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0 });
    const b = spawn(a.state, "b", made.mapId, { x: 13, y: 0 });
    const shot = strike(seed(b.state, [{ sides: 20, face: 9 }]), a.id, b.id, "shortbow", "far");
    expect(outputOn(shot.events, "attackRoll")).toMatchObject({ total: 14, dc: 16, degree: "failure" });
    expect(outputOn(shot.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "range-increment", type: "untyped", value: -2 })]),
    );
    expect(cf(shot.state.entities[a.id]).ammo?.["arrows"]).toBe(9);
  });

  test("beyond-max-range-illegal", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0 });
    const b = spawn(a.state, "b", made.mapId, { x: 73, y: 0 });
    const before = b.state.version;
    const denied = execute(
      b.state,
      env({ kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "shortbow" } }, "far"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("outOfReach");
    }
    expect(b.state.version).toBe(before);
    expect(cf(b.state.entities[a.id]).ammo?.["arrows"]).toBe(10);
  });

  test("melee-needs-adjacency", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0 });
    const far = spawn(a.state, "far", made.mapId, { x: 0, y: 2 });
    const near = spawn(far.state, "near", made.mapId, { x: 1, y: 1 });
    const denied = execute(
      near.state,
      env({ kind: "startActivity", activity: "strike", actor: a.id, targets: [far.id], params: { weapon: "dogslicer" } }, "far"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("outOfReach");
    }
    const hit = strike(seed(near.state, [{ sides: 20, face: 2 }]), a.id, near.id, "dogslicer", "near");
    expect(hit.ok).toBe(true);
    expect(outputOn(hit.events, "attackRoll")).toMatchObject({ degree: "failure" });
  });

  test("arrows-consumed-by-spendAmmo", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const miss = strike(seed(b.state, [{ sides: 20, face: 2 }]), a.id, b.id, "shortbow", "shot");
    expect(outputOn(miss.events, "attackRoll")).toMatchObject({ degree: "failure" });
    expect(miss.events.some((event) => event.command.type === "ammoSpent")).toBe(true);
    expect(cf(miss.state.entities[a.id]).ammo?.["arrows"]).toBe(9);
    expect(cf(miss.state.entities[a.id]).actions?.left).toBe(2);
    const emptied = run(
      miss.state,
      { kind: "override", inner: { kind: "setField", id: a.id, path: "fields.ammo", value: { arrows: 0 } } },
      "empty",
    );
    const before = emptied.state.version;
    const denied = execute(
      emptied.state,
      env({ kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "shortbow" } }, "dry"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("invariant");
      expect(denied.detail).toContain("no arrows");
    }
    expect(emptied.state.version).toBe(before);
  });

  test("reload-0", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const shot = strike(seed(b.state, [{ sides: 20, face: 2 }]), a.id, b.id, "shortbow", "bow");
    expect(cf(shot.state.entities[a.id]).actions).toEqual({ left: 2, reaction: true });
    const strikeFields = cf(a.state.entities[a.id]).strikes.find((item) => item.id === "shortbow");
    expect(strikeFields?.traits).toContain("reload-0");
  });

  test("goblin-scuttle-on-ally-stride", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a", name: "A" });
    const c = spawn(a.state, "c", made.mapId, { x: 0, y: 2, side: "a", name: "C" });
    const stride = run(
      c.state,
      { kind: "startActivity", activity: "stride", actor: c.id, targets: [], params: { x: 0, y: 1 } },
      "stride",
    );
    const paused = stride.state.pending?.paused;
    expect(paused?.decision.options?.map((option) => option.id)).toContain("use");
    expect(paused?.decision.prompt).toBe("Goblin Scuttle");
    const answered = run(
      stride.state,
      {
        kind: "resolveDecision",
        rootSeq: cfActivityRoot(stride.state),
        decisionId: paused!.decision.id,
        answer: { optionId: "use" },
      },
      "use",
    );
    expect(answered.state.entities[a.id]?.location).toMatchObject({ at: { x: 1, y: 0 } });
    expect(answered.state.entities[c.id]?.location).toMatchObject({ at: { x: 0, y: 1 } });
    expect(cf(answered.state.entities[a.id]).actions).toEqual({ left: 3, reaction: false });
    expect(answered.state.pending).toBeNull();
  });

  test("goblin-scuttle-not-on-step", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a" });
    const c = spawn(a.state, "c", made.mapId, { x: 2, y: 0, side: "a" });
    const stepped = run(
      c.state,
      { kind: "startActivity", activity: "step", actor: c.id, targets: [], params: { x: 1, y: 0 } },
      "step",
    );
    expect(stepped.state.pending).toBeNull();
    expect(stepped.state.entities[c.id]?.location).toMatchObject({ at: { x: 1, y: 0 } });
    expect(stepped.state.entities[a.id]?.location).toMatchObject({ at: { x: 0, y: 0 } });
    expect(cf(stepped.state.entities[a.id]).actions?.reaction ?? true).toBe(true);
  });

  test("goblin-scuttle-not-for-enemy", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a" });
    const b = spawn(a.state, "b", made.mapId, { x: 0, y: 2, side: "b" });
    const stride = run(
      b.state,
      { kind: "startActivity", activity: "stride", actor: b.id, targets: [], params: { x: 0, y: 1 } },
      "stride",
    );
    expect(stride.state.pending).toBeNull();
    expect(stride.state.entities[b.id]?.location).toMatchObject({ at: { x: 0, y: 1 } });
    expect(stride.state.entities[a.id]?.location).toMatchObject({ at: { x: 0, y: 0 } });
  });

  test("initiative-order", () => {
    const a = spawn(fresh(), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const c = spawn(b.state, "c", "world", { name: "C" });
    const started = run(
      seed(c.state, [
        { sides: 20, face: 10 },
        { sides: 20, face: 5 },
        { sides: 20, face: 15 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id, c.id] },
      "enc",
    );
    expect(started.state.encounter?.order).toEqual([c.id, a.id, b.id]);
    expect(started.state.encounter?.turnIndex).toBe(0);
    expect(cf(started.state.entities[c.id]).actions).toEqual({ left: 3, reaction: true });

    const tieA = spawn(fresh(), "ta", "world");
    const tieB = spawn(tieA.state, "tb", "world");
    const tieC = spawn(tieB.state, "tc", "world");
    const tied = run(
      seed(tieC.state, [
        { sides: 20, face: 10 },
        { sides: 20, face: 10 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [tieA.id, tieB.id, tieC.id] },
      "tie",
    );
    expect(tied.state.encounter?.order).toEqual([tieA.id, tieB.id, tieC.id]);
  });

  test("two-goblins-fight-to-death", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a", name: "A" });
    const b = spawn(a.state, "b", made.mapId, { x: 1, y: 0, side: "b", name: "B" });
    const started = run(
      seed(b.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
        { sides: 20, face: 12 },
        { sides: 6, face: 6 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [a.id, b.id] },
      "enc",
    );
    expect(started.state.encounter?.order).toEqual([a.id, b.id]);
    const killing = strike(started.state, a.id, b.id, "dogslicer", "kill");
    expect(outputOn(killing.events, "attackRoll")).toMatchObject({ total: 19, degree: "success" });
    expect(damageRows(killing)).toEqual([{ type: "slashing", applied: 6 }]);
    expect(cf(killing.state.entities[b.id]).hp.current).toBe(0);
    expect(hasAttribute(killing.state.entities[b.id]!, "dead")).toBe(true);
    expect(killing.events.some((event) => event.command.type === "died")).toBe(true);
    expect(killing.events.some((event) => event.command.type === "leftInitiative")).toBe(true);
    expect(killing.events.some((event) => event.command.type === "encounterEnded")).toBe(true);
    expect(killing.state.encounter).toBeNull();
    expect(cf(killing.state.entities[a.id]).hp.current).toBe(6);
  });

  test("initiative-uses-own-step", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const started = run(
      seed(b.state, [
        { sides: 20, face: 10 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id] },
      "enc",
    );
    const inits = started.events.filter((event) => event.command.type === "initiativeRolled");
    expect(inits).toHaveLength(2);
    expect(started.events.some((event) => event.command.type === "saveRolled")).toBe(false);
    for (const event of inits) {
      const payload = event.command.payload as { roll?: { dc?: number; degree?: string; formula?: string } };
      expect(payload.roll?.dc).toBeUndefined();
      expect(payload.roll?.degree).toBeUndefined();
      expect(payload.roll?.formula).not.toContain("dc=");
    }
    expect(outputOn(started.events, "init0")).toMatchObject({ total: 12, die: 10, stat: "perception" });
  });

  test("initiative-hook-matches-rollInitiative", () => {
    const a = spawn(fresh(), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const boosted = run(
      b.state,
      {
        kind: "addEffect",
        target: b.id,
        effect: {
          slug: "test-init-boost",
          kind: "other",
          duration: { kind: "unlimited" },
          hooks: [
            {
              kind: "modifier",
              on: "rollInitiative",
              mod: { slug: "init-boost", type: "untyped", selector: "perception", value: 2 },
            },
          ],
        },
      },
      "boost",
    );
    const started = run(
      seed(boosted.state, [
        { sides: 20, face: 10 },
        { sides: 20, face: 10 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id] },
      "enc",
    );
    expect(started.state.encounter?.order).toEqual([b.id, a.id]);
    expect(outputOn(started.events, "init1")).toMatchObject({ total: 14 });
    const save = withTestActivities(
      [
        defineActivity({
          kind: "test-save-once",
          cost: { free: true },
          run(view, step) {
            if (step === 0) {
              return { do: [savingThrow(view.actor, { stat: "perception", dc: 10 })], done: true };
            }
            return { done: true };
          },
        }),
      ],
      () =>
        run(
          seed(boosted.state, [{ sides: 20, face: 10 }]),
          { kind: "startActivity", activity: "test-save-once", actor: b.id, targets: [] },
          "save",
        ),
    );
    expect(outputOn(save.events, "savingThrow")).toMatchObject({ total: 12, dc: 10 });
    expect(outputOn(save.events, "savingThrow")?.["modifiers"]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "init-boost" })]),
    );
  });

  test("map-from-world-hook", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const removed = run(
      b.state,
      { kind: "removeEffect", target: "world", effectId: "core_multiple-attack-penalty" },
      "rm",
    );
    const first = strike(seed(removed.state, [{ sides: 20, face: 10 }, { sides: 6, face: 1 }, { sides: 20, face: 10 }]), a.id, b.id, "dogslicer", "m1");
    const second = strike(first.state, a.id, b.id, "dogslicer", "m2");
    expect(cf(first.state.entities[a.id]).attacksThisTurn).toBe(1);
    expect(outputOn(second.events, "attackRoll")).toMatchObject({ total: 17 });
    expect(outputOn(second.events, "attackRoll")?.["modifiers"]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty" })]),
    );
  });

  test("map-counts-miss", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const first = strike(seed(b.state, [{ sides: 20, face: 2 }, { sides: 20, face: 10 }]), a.id, b.id, "dogslicer", "miss");
    expect(outputOn(first.events, "attackRoll")).toMatchObject({ degree: "failure" });
    expect(cf(first.state.entities[a.id]).attacksThisTurn).toBe(1);
    const second = strike(first.state, a.id, b.id, "dogslicer", "second");
    expect(outputOn(second.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -4 })]),
    );
    expect(outputOn(second.events, "attackRoll")).toMatchObject({ total: 13 });
  });

  test("not-your-turn-rejected", () => {
    const a = spawn(fresh(), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const started = run(
      seed(b.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id] },
      "enc",
    );
    expect(started.state.encounter?.order).toEqual([a.id, b.id]);
    const denied = execute(
      started.state,
      env({ kind: "startActivity", activity: "strike", actor: b.id, targets: [a.id], params: { weapon: "dogslicer" } }, "off"),
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("notYourTurn");
    }
  });

  test("reaction-off-turn-allowed", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a", name: "A" });
    const b = spawn(a.state, "b", made.mapId, { x: 5, y: 0, side: "b", name: "B" });
    const c = spawn(b.state, "c", made.mapId, { x: 0, y: 2, side: "a", name: "C" });
    const started = run(
      seed(c.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
        { sides: 20, face: 10 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [a.id, b.id, c.id] },
      "enc",
    );
    expect(started.state.encounter?.order[0]).toBe(a.id);
    const stride = run(
      started.state,
      { kind: "startActivity", activity: "stride", actor: a.id, targets: [], params: { x: 0, y: 1 } },
      "stride",
    );
    const paused = stride.state.pending?.paused;
    expect(paused?.decision.prompt).toBe("Goblin Scuttle");
    const answered = run(
      stride.state,
      {
        kind: "resolveDecision",
        rootSeq: cfActivityRoot(stride.state),
        decisionId: paused!.decision.id,
        answer: { optionId: "use" },
      },
      "use",
    );
    expect(answered.state.entities[a.id]?.location).toMatchObject({ at: { x: 0, y: 1 } });
    expect(answered.ok).toBe(true);
  });

  test("encounter-auto-ends-one-side-left", () => {
    const a = spawn(fresh(), "a", "world", { side: "a" });
    const b = spawn(a.state, "b", "world", { side: "a" });
    const c = spawn(b.state, "c", "world", { side: "b" });
    const started = run(
      seed(c.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 10 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id, c.id] },
      "enc",
    );
    expect(started.state.encounter?.order).toEqual([a.id, b.id, c.id]);
    const killed = run(started.state, { kind: "killEntity", id: c.id }, "kill");
    expect(hasAttribute(killed.state.entities[c.id]!, "dead")).toBe(true);
    expect(killed.state.encounter).toBeNull();
  });

  test("dead-does-not-block", () => {
    const made = grid(fresh());
    const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, name: "A" });
    const b = spawn(a.state, "b", made.mapId, { x: 1, y: 0, name: "B" });
    const killed = run(b.state, { kind: "killEntity", id: b.id }, "kill");
    expect(hasAttribute(killed.state.entities[b.id]!, "dead")).toBe(true);
    const stepped = run(
      killed.state,
      { kind: "startActivity", activity: "stride", actor: a.id, targets: [], params: { x: 1, y: 0 } },
      "through",
    );
    expect(stepped.state.entities[a.id]?.location).toMatchObject({ at: { x: 1, y: 0 } });
  });

  test("roll-format-negative-modifier", () => {
    const a = spawn(fresh(), "a", "world");
    const b = spawn(a.state, "b", "world");
    const seeded = seed(b.state, [
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
    ]);
    const first = strike(seeded, a.id, b.id, "shortbow", "n1");
    const second = strike(first.state, a.id, b.id, "shortbow", "n2");
    const third = strike(second.state, a.id, b.id, "shortbow", "n3");
    expect(formulas(third)).toContain("1d20-3");
    expect(formulas(third).some((row) => row.includes("+-"))).toBe(false);
    expect(outputOn(third.events, "attackRoll")?.["modifiers"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "multiple-attack-penalty", value: -10 })]),
    );
  });
});

function cfActivityRoot(state: WorldState): number {
  const paused = state.pending?.paused;
  if (!paused) {
    throw new Error("no pause");
  }
  const entity = state.entities[paused.activityId];
  if (!entity || entity.kind !== "activity") {
    throw new Error("paused activity missing");
  }
  return entity.fields.rootSeq;
}
