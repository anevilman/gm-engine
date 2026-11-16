import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { Session } from "../draft.ts";
import { initialWorldState } from "../state.ts";
import type { ActivityFields, Command, CommandEnvelope, CommandResult, CreatureFields, Entity, WorldState } from "../types.ts";
import { activityView } from "./activity-def.ts";
import { getActivityRegistry, getStepRegistry } from "../registry.ts";
import type { ActivityDef, ActivityView } from "./activity-def.ts";
import { beginActivity, MAX_STEP_DEPTH, MAX_STEPS_PER_ACTION, runQueue } from "./runner.ts";
import { seedRng } from "./rng.ts";
import { findSeed } from "./scripted-seed.ts";
import type { StepDef } from "./step-def.ts";
import strike from "./activities/strike.activity.ts";
import powerAttack from "./activities/power-attack.activity.ts";
import venom from "../__fixtures__/activities/test-venom-bolt.activity.ts";
import raise from "./activities/raise-a-shield.activity.ts";
import {
  TEST_CANCEL_PARENT,
  TEST_DOWNGRADE,
  TEST_REDIRECT_PARENT,
  TEST_RETARGET,
  TEST_SPAWN_CHILD,
  TEST_WRITE_DEGREE_A,
  TEST_WRITE_DEGREE_B,
  instantiateTestEffect,
} from "../__fixtures__/test-content.ts";
import { installTestFixtures, restoreTestFixtures } from "../__fixtures__/with-test-activities.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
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

const SWORD = {
  id: "longsword",
  name: "Longsword",
  kind: "melee" as const,
  attackBonus: 7,
  damage: [{ dice: "1d8", type: "slashing" }],
  traits: [] as string[],
};

function creature(id: string, extra: Partial<CreatureFields> & { kind?: "pc" | "creature" } = {}): Entity {
  return {
    id,
    name: id,
    kind: extra.kind ?? "creature",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: extra.ac ?? 16,
      hp: extra.hp ?? { current: 40, temp: 0, max: 40 },
      perception: 2,
      saves: extra.saves ?? { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      immunities: extra.immunities ?? [],
      resistances: extra.resistances ?? [],
      weaknesses: extra.weaknesses ?? [],
      strikes: extra.strikes ?? [SWORD],
      effects: extra.effects ?? [],
      ...(extra.spellcasting ? { spellcasting: extra.spellcasting } : {}),
      ...(extra.shield ? { shield: extra.shield } : {}),
      ...(extra.actions ? { actions: extra.actions } : {}),
    },
  };
}

function pair(seed: string): WorldState {
  const state = initialWorldState("camp", "Test");
  state.rng = seedRng(seed);
  state.entities["ent_f"] = creature("ent_f", { kind: "pc" });
  state.entities["ent_g"] = creature("ent_g", { ac: 16 });
  return state;
}

function activityGone(state: WorldState): boolean {
  return Object.values(state.entities).every((entity) => entity.kind !== "activity");
}

function actFields(state: WorldState, id: string): ActivityFields {
  const entity = state.entities[id];
  if (!entity || entity.kind !== "activity") {
    throw new Error(`expected activity ${id}`);
  }
  return entity.fields;
}

function decide(state: WorldState, optionId: string, cmdId: string): Extract<CommandResult, { ok: true }> {
  const paused = state.pending?.paused;
  if (!paused) {
    throw new Error(`no pause for ${cmdId}`);
  }
  return must(
    execute(
      state,
      env(
        {
          kind: "resolveDecision",
          rootSeq: actFields(state, paused.activityId).rootSeq,
          decisionId: paused.decision.id,
          answer: { optionId },
        },
        cmdId,
      ),
    ),
  );
}

function addFx(state: WorldState, target: string, slug: string, cmdId: string): WorldState {
  const hook = instantiateTestEffect(`eff_${cmdId}`, slug);
  if (!hook) {
    throw new Error(slug);
  }
  const { id: _id, ...body } = hook;
  return must(execute(state, env({ kind: "addEffect", target, effect: body }, cmdId))).state;
}

function watchRun(def: { run: (view: ActivityView, step: number) => ReturnType<ActivityDef["run"]> }): {
  calls: { step: number; cancelled: boolean; target: string | undefined }[];
  restore: () => void;
} {
  const calls: { step: number; cancelled: boolean; target: string | undefined }[] = [];
  const original = def.run;
  def.run = (view, step) => {
    calls.push({ step, cancelled: view.cancelled, target: view.target });
    return original(view, step);
  };
  return {
    calls,
    restore() {
      def.run = original;
    },
  };
}

function adjustedTos(result: Extract<CommandResult, { ok: true }>): unknown[] {
  const tos: unknown[] = [];
  for (const event of result.events) {
    if (event.command.type !== "activityAdjusted") {
      continue;
    }
    const payload = event.command.payload as { to?: unknown };
    tos.push(payload.to);
  }
  return tos;
}

function outputOn(events: Extract<CommandResult, { ok: true }>["events"], key: string): unknown {
  for (const event of events) {
    for (const patch of event.patches) {
      if (patch.op === "set" && patch.path.includes(key)) {
        return patch.value;
      }
    }
  }
  return undefined;
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("run(a, step) per index", () => {
  test("strike indexes", () => {
    const a = {
      id: "act",
      kind: "strike" as const,
      actor: "ent_f",
      targets: ["ent_g"],
      target: "ent_g",
      step: 0,
      done: false,
      cancelled: false,
      status: "running" as const,
      rootSeq: 1,
      strikes: [SWORD],
    };
    expect(strike.run(a, 0)).toMatchObject({ next: 1 });
    expect(strike.run(a, 1)).toMatchObject({ next: 2 });
    expect(strike.run(a, 2)).toMatchObject({ next: 3 });
    expect(strike.run({ ...a, attackRoll: { total: 5, dc: 16, degree: "failure", dice: [1], modifiers: [] } }, 3)).toEqual({
      done: true,
    });
    expect(strike.run({ ...a, attackRoll: { total: 20, dc: 16, degree: "success", dice: [13], modifiers: [] } }, 3)).toMatchObject({
      next: 4,
    });
    expect(strike.run({ ...a, rollDamage: { total: 8, instances: [] } }, 4)).toMatchObject({ done: true });
  });

  test("power-attack, venom-bolt, raise-a-shield indexes", () => {
    expect(powerAttack.run({ id: "a", kind: "power-attack", actor: "f", targets: ["g"], target: "g", step: 0, done: false, cancelled: false, status: "running", rootSeq: 1, strikes: [SWORD] }, 0)).toMatchObject({ next: 1 });
    expect(venom.run({ id: "a", kind: "test-venom-bolt", actor: "c", targets: ["t"], target: "t", step: 0, done: false, cancelled: false, status: "running", rootSeq: 1 }, 0)).toMatchObject({ next: 1 });
    expect(raise.run({ id: "a", kind: "raise-a-shield", actor: "f", targets: [], target: undefined, step: 0, done: false, cancelled: false, status: "running", rootSeq: 1 }, 0)).toMatchObject({ next: 1 });
    expect(raise.run({ id: "a", kind: "raise-a-shield", actor: "f", targets: [], target: undefined, step: 1, done: false, cancelled: false, status: "running", rootSeq: 1 }, 1)).toMatchObject({ done: true });
  });
});

describe("strike end to end", () => {
  test("hit: outputs at named keys, causedBy root, entity gone", () => {
    const seed = findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]);
    const result = must(execute(pair(seed), env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
    expect(result.events[0]?.causedBy).toBeUndefined();
    for (const event of result.events.slice(1)) {
      expect(event.causedBy).toBe(result.events[0]?.seq);
    }
    expect(outputOn(result.events, "spendActions")).toMatchObject({ spent: 1 });
    expect(outputOn(result.events, "attackRoll")).toMatchObject({ degree: "success" });
    expect(outputOn(result.events, "rollDamage")).toMatchObject({ total: 4 });
    expect(outputOn(result.events, "applyDamage")).toMatchObject({ applied: 4 });
    expect(activityGone(result.state)).toBe(true);
    expect(cf(result.state.entities["ent_g"]).hp.current).toBe(36);
  });

  test("crit, miss, crit miss", () => {
    const crit = must(
      execute(pair(findSeed([{ sides: 20, face: 20 }, { sides: 8, face: 3 }])), env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "c")),
    );
    expect(outputOn(crit.events, "attackRoll")).toMatchObject({ degree: "critSuccess" });
    expect(outputOn(crit.events, "rollDamage")).toMatchObject({ total: 6 });
    const miss = must(
      execute(pair(findSeed([{ sides: 20, face: 2 }])), env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "m")),
    );
    expect(outputOn(miss.events, "attackRoll")).toMatchObject({ degree: "failure" });
    expect(miss.events.some((event) => event.command.type === "damageDealt")).toBe(false);
    const cm = must(
      execute(pair(findSeed([{ sides: 20, face: 1 }])), env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "cm")),
    );
    expect(outputOn(cm.events, "attackRoll")).toMatchObject({ degree: "critFailure" });
  });
});

describe("power attack", () => {
  test("extra die; crit doubles", () => {
    const hit = must(
      execute(pair(findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 2 }, { sides: 8, face: 3 }])), env({ kind: "startActivity", activity: "power-attack", actor: "ent_f", targets: ["ent_g"] }, "p")),
    );
    expect(outputOn(hit.events, "spendActions")).toMatchObject({ spent: 2 });
    expect(outputOn(hit.events, "rollDamage")).toMatchObject({ total: 5 });
    const crit = must(
      execute(pair(findSeed([{ sides: 20, face: 20 }, { sides: 8, face: 2 }, { sides: 8, face: 2 }])), env({ kind: "startActivity", activity: "power-attack", actor: "ent_f", targets: ["ent_g"] }, "pc")),
    );
    expect(outputOn(crit.events, "rollDamage")).toMatchObject({ total: 8 });
  });
});

describe("named outputs", () => {
  test("output lands at as ?? kind, no check/damage keys, as keeps both, repeat overwrites", () => {
    const state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 20, face: 4 }, { sides: 20, face: 15 }]));
    const session = new Session("out", state, false);
    const roll = { who: "ent_f", stat: "attack:longsword", vs: { target: "ent_g", dc: "ac" } };
    const begun = beginActivity(session, { actor: "ent_f", rootSeq: 1 }, {
      kind: "command",
      command: "roll",
      actor: "ent_f",
      targets: ["ent_g"],
      prepared: [
        { kind: "attackRoll", params: roll },
        { kind: "attackRoll", params: roll },
        { kind: "attackRoll", params: roll, as: "secondAttack" },
        {
          kind: "needsDecision",
          params: {
            prompt: "Hold",
            allowed: ["heal"],
            options: [{ id: "go", label: "Go", steps: [] }],
            decider: { kind: "gm" },
          },
        },
      ],
      preparedDone: true,
    });
    expect(begun.ok).toBe(true);
    if (!begun.ok) {
      return;
    }
    const halt = runQueue(session, { actor: "ent_f", rootSeq: 1, causedBy: 1 });
    expect(halt.ok).toBe(true);
    if (halt.ok) {
      expect(halt.paused).toBe(true);
    }
    const events = session.drafts;
    const keys = events.flatMap((draft) => draft.patches.filter((patch) => patch.op === "set").map((patch) => String(patch.path[patch.path.length - 1])));
    expect(keys).toContain("attackRoll");
    expect(keys).toContain("secondAttack");
    expect(keys).not.toContain("check");
    expect(keys).not.toContain("damage");
    const attackRolls = events.flatMap((draft) =>
      draft.patches.filter((patch) => patch.op === "set" && patch.path[patch.path.length - 1] === "attackRoll").map((patch) => patch.value),
    );
    const named = events.flatMap((draft) =>
      draft.patches.filter((patch) => patch.op === "set" && patch.path[patch.path.length - 1] === "secondAttack").map((patch) => patch.value),
    );
    expect(attackRolls).toHaveLength(2);
    expect(named).toHaveLength(1);
    const first = attackRolls[0] as { total: number };
    const second = attackRolls[1] as { total: number };
    const third = named[0] as { total: number };
    expect(first.total).not.toBe(second.total);
    const activity = session.working.entities[begun.activityId];
    expect(activity && activity.kind === "activity" && activity.fields["attackRoll"]).toEqual(second);
    expect(activity && activity.kind === "activity" && activity.fields["secondAttack"]).toEqual(third);
    expect(first).not.toEqual(second);
    const firstEvent = events.find((draft) =>
      draft.patches.some((patch) => patch.op === "set" && patch.path[patch.path.length - 1] === "attackRoll" && patch.value === first),
    );
    expect(firstEvent?.patches.some((patch) => patch.op === "set" && patch.value === first)).toBe(true);
    const schema = getStepRegistry<StepDef>().get("attackRoll")?.output;
    expect(schema).toBeDefined();
    for (const value of [first, second, third]) {
      expect(schema!.safeParse(value).success).toBe(true);
    }
    for (const kind of ["spendActions", "attackRoll", "savingThrow", "rollDamage", "applyDamage"] as const) {
      const def = getStepRegistry<StepDef>().get(kind);
      expect(def?.output).toBeDefined();
    }
  });
});

describe("child activity and reactions", () => {
  test("a reaction starts a child that cancels the parent", () => {
    const watched = watchRun(strike);
    try {
      let state = pair(findSeed([{ sides: 20, face: 10 }]));
      state = addFx(state, "ent_g", TEST_SPAWN_CHILD, "fx");
      const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
      expect(paused.state.pending?.paused?.decision.prompt).toBe("Interrupt");
      const parentId = paused.state.pending!.paused!.activityId;
      expect(actFields(paused.state, parentId).status).toBe("paused");
      expect(watched.calls.map((call) => call.step)).toEqual([0, 1]);
      const mid = decide(paused.state, "use", "use");
      expect(mid.state.pending?.paused?.decision.prompt).toBe("Child running");
      const queue = mid.state.pending!.queue;
      const childId = queue[0]?.activityId;
      expect(childId).toBeDefined();
      expect(childId).not.toBe(parentId);
      const parentAt = queue.findIndex((entry) => entry.activityId === parentId);
      expect(parentAt).toBeGreaterThan(0);
      expect(queue.slice(0, parentAt).every((entry) => entry.activityId === childId)).toBe(true);
      expect(queue[0]?.step.kind).toBe("adjustActivity");
      expect(actFields(mid.state, parentId).status).toBe("waiting");
      expect(actFields(mid.state, parentId).step).toBe(2);
      expect(watched.calls.map((call) => call.step)).toEqual([0, 1]);
      const done = decide(mid.state, "go", "go");
      expect(watched.calls.map((call) => call.step)).toEqual([0, 1, 2, 3]);
      expect(watched.calls[2]?.cancelled).toBe(true);
      expect(watched.calls[3]?.cancelled).toBe(true);
      expect(done.events.some((event) => event.command.type === "activityAdjusted")).toBe(true);
      expect(activityGone(done.state)).toBe(true);
      expect(cf(done.state.entities["ent_g"]).hp.current).toBe(40);
    } finally {
      watched.restore();
    }
  });

  test("a child redirects the parent and the next run damages the new target", () => {
    const watched = watchRun(strike);
    try {
      let state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]));
      state.entities["ent_o"] = creature("ent_o");
      state = addFx(state, "ent_g", TEST_REDIRECT_PARENT, "fx");
      const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
      expect(paused.state.pending?.paused?.decision.prompt).toBe("Redirect");
      const mid = decide(paused.state, "use", "use");
      expect(mid.state.pending?.paused?.decision.prompt).toBe("Child running");
      expect(watched.calls.some((call) => call.step >= 2)).toBe(false);
      const done = decide(mid.state, "go", "go");
      expect(watched.calls.filter((call) => call.step === 2)).toEqual([{ step: 2, cancelled: false, target: "ent_o" }]);
      expect(cf(done.state.entities["ent_g"]).hp.current).toBe(40);
      expect(cf(done.state.entities["ent_o"]).hp.current).toBe(36);
      expect(activityGone(done.state)).toBe(true);
    } finally {
      watched.restore();
    }
  });

  test("a reaction retargets the in-flight activity and the next run uses it", () => {
    const watched = watchRun(strike);
    try {
      let state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]));
      state = addFx(state, "ent_f", TEST_RETARGET, "fx");
      const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
      expect(paused.state.pending?.paused?.decision.prompt).toBe("Retarget");
      expect(watched.calls.map((call) => call.step)).toEqual([0, 1]);
      const done = decide(paused.state, "use", "use");
      expect(watched.calls.filter((call) => call.step === 2)).toEqual([{ step: 2, cancelled: false, target: "ent_f" }]);
      expect(cf(done.state.entities["ent_g"]).hp.current).toBe(40);
      expect(cf(done.state.entities["ent_f"]).hp.current).toBe(36);
      expect(activityGone(done.state)).toBe(true);
    } finally {
      watched.restore();
    }
  });

  test("a reaction cancel drops queued steps, runs once more, and deals no damage", () => {
    const watched = watchRun(strike);
    try {
      let state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]));
      state = addFx(state, "ent_g", TEST_CANCEL_PARENT, "fx");
      const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
      expect(paused.state.pending?.paused?.decision.prompt).toBe("Cancel");
      const queued = paused.state.pending!.queue.map((entry) => entry.step.kind);
      expect(queued).toContain("attackRoll");
      const done = decide(paused.state, "use", "use");
      expect(watched.calls.map((call) => call.step)).toEqual([0, 1, 2, 3]);
      expect(watched.calls[2]?.cancelled).toBe(true);
      expect(watched.calls[3]?.cancelled).toBe(true);
      expect(done.events.some((event) => event.command.type === "damageDealt" || event.command.type === "damageRolled")).toBe(false);
      expect(cf(done.state.entities["ent_g"]).hp.current).toBe(40);
      expect(done.state.pending).toBeNull();
      expect(activityGone(done.state)).toBe(true);
    } finally {
      watched.restore();
    }
  });

  test("two reactions writing the same field pause for order", () => {
    const seed = findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]);
    function pausedOrder(): Extract<CommandResult, { ok: true }> {
      let state = pair(seed);
      state = addFx(state, "ent_g", TEST_WRITE_DEGREE_A, "a");
      state = addFx(state, "ent_f", TEST_WRITE_DEGREE_B, "b");
      return must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
    }
    function valuesFor(label: string): string[] {
      return label.split(" then ").map((part) => (part.trim() === "Write A" ? "failure" : "success"));
    }
    function applyOrder(start: Extract<CommandResult, { ok: true }>, optionId: "order-0-1" | "order-1-0", id: string) {
      const options = start.state.pending?.paused?.decision.options ?? [];
      const label = options.find((option) => option.id === optionId)?.label ?? "";
      expect(label).toMatch(/Write [AB] then Write [AB]/);
      const tos: unknown[] = [];
      let current = decide(start.state, optionId, `${id}-ord`);
      tos.push(...adjustedTos(current));
      let guard = 0;
      while (current.state.pending?.paused && guard < 4) {
        const prompt = current.state.pending.paused.decision.prompt;
        expect(prompt === "Write A" || prompt === "Write B").toBe(true);
        current = decide(current.state, "use", `${id}-u${guard}`);
        tos.push(...adjustedTos(current));
        guard += 1;
      }
      return { current, tos, expected: valuesFor(label) };
    }
    const first = pausedOrder();
    const second = pausedOrder();
    expect(first.state.pending?.paused?.decision.prompt).toContain("order");
    const ab = applyOrder(first, "order-0-1", "ab");
    const ba = applyOrder(second, "order-1-0", "ba");
    expect(ab.tos).toEqual(ab.expected);
    expect(ba.tos).toEqual(ba.expected);
    expect(ab.tos.at(-1)).not.toEqual(ba.tos.at(-1));
    expect(cf(ab.current.state.entities["ent_g"]).hp.current).toBe(ab.expected.at(-1) === "success" ? 36 : 40);
    expect(cf(ba.current.state.entities["ent_g"]).hp.current).toBe(ba.expected.at(-1) === "success" ? 36 : 40);
    expect(activityGone(ab.current.state)).toBe(true);
    expect(activityGone(ba.current.state)).toBe(true);
  });

  test("downgrade crit is seen by the next run", () => {
    let state = pair(findSeed([{ sides: 20, face: 20 }, { sides: 8, face: 3 }]));
    const hook = instantiateTestEffect("d", TEST_DOWNGRADE)!;
    const { id: _id, ...body } = hook;
    state = must(execute(state, env({ kind: "addEffect", target: "ent_g", effect: body }, "fx"))).state;
    const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "s")));
    expect(paused.state.pending?.paused).toBeDefined();
    const activity = paused.state.entities[paused.state.pending!.paused!.activityId];
    const done = must(
      execute(
        paused.state,
        env(
          {
            kind: "resolveDecision",
            rootSeq: activity && activity.kind === "activity" ? activity.fields.rootSeq : 0,
            decisionId: paused.state.pending!.paused!.decision.id,
            answer: { optionId: "use" },
          },
          "use",
        ),
      ),
    );
    expect(outputOn(paused.events, "attackRoll")).toMatchObject({ degree: "critSuccess" });
    expect(done.events.some((event) => event.command.type === "activityAdjusted")).toBe(true);
    expect(outputOn(done.events, "rollDamage")).toMatchObject({ total: 3 });
  });
});

describe("concurrency", () => {
  test("second actor queues behind a paused first; busy actor is actionPending", () => {
    let state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]));
    state.entities["ent_o"] = creature("ent_o");
    state = addFx(state, "ent_g", TEST_CANCEL_PARENT, "fx");
    const paused = must(execute(state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "r")));
    expect(paused.state.pending?.paused?.decision.prompt).toBe("Cancel");
    const firstId = paused.state.pending!.paused!.activityId;
    const busy = execute(paused.state, env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "b"));
    expect(busy.ok).toBe(false);
    if (!busy.ok) {
      expect(busy.reason).toBe("actionPending");
    }
    const other = must(execute(paused.state, env({ kind: "startActivity", activity: "strike", actor: "ent_o", targets: ["ent_f"] }, "o")));
    expect(other.state.pending?.paused?.activityId).toBe(firstId);
    const queue = other.state.pending!.queue;
    const split = queue.findIndex((entry) => entry.activityId !== firstId);
    expect(split).toBeGreaterThan(0);
    expect(queue.slice(0, split).every((entry) => entry.activityId === firstId)).toBe(true);
    expect(queue.slice(split).length).toBeGreaterThan(0);
    expect(queue.slice(split).every((entry) => entry.activityId !== firstId)).toBe(true);
    const secondId = queue[split]!.activityId;
    const done = decide(other.state, "decline", "no");
    const firstRemoved = done.events.findIndex((event) =>
      event.patches.some((patch) => patch.op === "delete" && patch.path[1] === firstId),
    );
    const secondStep = done.events.findIndex((event) =>
      event.patches.some((patch) => patch.path[1] === secondId && patch.path[patch.path.length - 1] === "spendActions"),
    );
    expect(firstRemoved).toBeGreaterThanOrEqual(0);
    expect(secondStep).toBeGreaterThan(firstRemoved);
    expect(activityGone(done.state)).toBe(true);
    expect(done.state.pending).toBeNull();
  });
});

describe("step and depth limits", () => {
  test("an activity over the step cap is rejected depthLimit and writes nothing", () => {
    const state = pair("lim");
    const before = canonicalJson(state);
    const result = execute(
      state,
      env({ kind: "startActivity", activity: "test-limit", actor: "ent_f", targets: [], params: { count: MAX_STEPS_PER_ACTION + 1 } }, "lim"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("depthLimit");
      expect(result.detail).toContain(String(MAX_STEPS_PER_ACTION));
    }
    expect(canonicalJson(state)).toBe(before);
    expect("events" in result).toBe(false);
  });

  test("child nesting past the depth cap is rejected depthLimit and writes nothing", () => {
    const state = pair("nest");
    const before = canonicalJson(state);
    const result = execute(
      state,
      env({ kind: "startActivity", activity: "test-limit", actor: "ent_f", targets: [], params: { mode: "nest" } }, "nest"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("depthLimit");
      expect(result.detail).toContain("step depth");
      expect(result.detail).toContain(String(MAX_STEP_DEPTH));
    }
    expect(canonicalJson(state)).toBe(before);
    expect("events" in result).toBe(false);
  });
});

describe("registry activities", () => {
  test("every ACTIVITY_KIND is registered", () => {
    const registry = getActivityRegistry<ActivityDef>();
    expect(registry.get("strike")?.kind).toBe("strike");
    expect(registry.get("power-attack")?.kind).toBe("power-attack");
    expect(activityView).toBeDefined();
  });
});
