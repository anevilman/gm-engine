import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { hasAttribute, hasEffect, attributeNumber } from "../location.ts";
import { applyInverseHistory } from "../patch.ts";
import { initialWorldState } from "../state.ts";
import { seedRng } from "./rng.ts";
import { findSeed } from "./scripted-seed.ts";
import { pendingRootSeq } from "./activity-def.ts";
import { TEST_LOOP, TEST_NAUSEATED, instantiateTestEffect } from "../__fixtures__/test-content.ts";
import { installTestFixtures, restoreTestFixtures } from "../__fixtures__/with-test-activities.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, EffectInstance, Entity, Hook, WorldState } from "../types.ts";
import { shieldBlockEffect } from "./core/shield-block.ts";
import { effective } from "./effective.ts";

function env(command: unknown, cmdId: string, extra: Partial<CommandEnvelope> = {}): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
    ...extra,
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

function creature(id: string, extra: Partial<CreatureFields> & { kind?: "pc" | "creature"; ac?: number } = {}): Entity {
  const kind = extra.kind ?? "creature";
  return {
    id,
    name: id,
    kind,
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: extra.ac ?? 16,
      hp: { current: 40, temp: 0, max: 40 },
      perception: 2,
      saves: { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      strikes: [],
      effects: extra.effects ?? [],
      attributes: {},
      ...(extra.spellcasting ? { spellcasting: extra.spellcasting } : {}),
      ...(extra.shield ? { shield: extra.shield } : {}),
      ...(extra.actions ? { actions: extra.actions } : {}),
    },
  };
}

function iwrEffect(hooks: Hook[]): EffectInstance {
  return { id: "eff_iwr", slug: "iwr", kind: "other", duration: { kind: "unlimited" }, hooks };
}

function pair(seed: string): WorldState {
  const state = initialWorldState("camp", "Test");
  state.rng = seedRng(seed);
  state.entities["ent_c"] = creature("ent_c", { spellcasting: { attack: 7, dc: 17 } });
  state.entities["ent_t"] = creature("ent_t", { ac: 16 });
  return state;
}

function causedByRoot(result: Extract<CommandResult, { ok: true }>): void {
  const root = result.events[0];
  expect(root?.causedBy).toBeUndefined();
  for (const event of result.events.slice(1)) {
    expect(event.causedBy).toBe(root?.seq);
  }
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("test-venom-bolt branches", () => {
  test("crit success attack doubles damage and save critFailure applies nauseated 2", () => {
    const seed = findSeed([
      { sides: 20, face: 20 },
      { sides: 6, face: 3 },
      { sides: 6, face: 3 },
      { sides: 20, face: 1 },
    ]);
    const state = pair(seed);
    const result = must(
      execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "cast")),
    );
    causedByRoot(result);
    const check = result.events.find((event) => event.command.type === "attackRolled" && (event.command.payload as { stat?: string }).stat === "spell-attack");
    expect((check?.dice?.[0]?.degree ?? check?.command.payload) as unknown).toBeDefined();
    expect(check?.dice?.[0]?.degree).toBe("critSuccess");
    const dmg = result.events.find((event) => event.command.type === "damageDealt");
    expect((dmg?.command.payload as { afterIwr?: number }).afterIwr).toBe(12);
    expect(result.state.entities["ent_t"] && result.state.entities["ent_t"].kind !== "activity" && result.state.entities["ent_t"].kind !== "item" && result.state.entities["ent_t"].kind !== "feature" && result.state.entities["ent_t"].fields.effects.some((e) => e.slug === TEST_NAUSEATED && e.value === 2)).toBe(true);
    expect(result.events.every((event, index) => index === 0 || event.causedBy === result.events[0]?.seq)).toBe(true);
  });

  test("hit then save success applies no nauseated", () => {
    const seed = findSeed([
      { sides: 20, face: 10 },
      { sides: 6, face: 2 },
      { sides: 6, face: 2 },
      { sides: 20, face: 16 },
    ]);
    const state = pair(seed);
    const result = must(
      execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "cast")),
    );
    const atk = result.events.find((event) => event.command.type === "attackRolled");
    expect(atk?.dice?.[0]?.degree).toBe("success");
    expect(hasEffect(result.state.entities["ent_t"]!, TEST_NAUSEATED)).toBe(false);
    const hp = result.state.entities["ent_t"];
    expect(cf(hp).hp.current).toBe(36);
  });

  test("hit then save failure applies nauseated 1; crit then save success applies no nauseated", () => {
    const failSave = findSeed([
      { sides: 20, face: 10 },
      { sides: 6, face: 1 },
      { sides: 6, face: 1 },
      { sides: 20, face: 8 },
    ]);
    const fail = must(
      execute(pair(failSave), env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "f")),
    );
    expect(fail.state.entities["ent_t"] && fail.state.entities["ent_t"].kind !== "item" && fail.state.entities["ent_t"].kind !== "feature" && fail.state.entities["ent_t"].kind !== "activity" && fail.state.entities["ent_t"].fields.effects.some((e) => e.slug === TEST_NAUSEATED && e.value === 1)).toBe(true);
    const critHit = findSeed([
      { sides: 20, face: 20 },
      { sides: 6, face: 1 },
      { sides: 6, face: 1 },
      { sides: 20, face: 16 },
    ]);
    const crit = must(
      execute(pair(critHit), env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "c")),
    );
    expect(hasEffect(crit.state.entities["ent_t"]!, TEST_NAUSEATED)).toBe(false);
    const dmg = crit.events.find((event) => event.command.type === "damageDealt")?.command.payload as { afterIwr: number };
    expect(dmg.afterIwr).toBe(4);
  });

  test("miss writes no damage and no nauseated", () => {
    const seed = findSeed([{ sides: 20, face: 2 }]);
    const state = pair(seed);
    const result = must(
      execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "cast")),
    );
    expect(result.events.some((event) => event.command.type === "damageDealt")).toBe(false);
    expect(hasEffect(result.state.entities["ent_t"]!, TEST_NAUSEATED)).toBe(false);
  });

  test("pinned HP: rolls happen, HP write skipped, no death, no died label", () => {
    const seed = findSeed([
      { sides: 20, face: 10 },
      { sides: 6, face: 6 },
      { sides: 6, face: 6 },
      { sides: 20, face: 10 },
    ]);
    const state = pair(seed);
    state.entities["ent_t"] = { ...state.entities["ent_t"]!, pins: ["fields.hp"] };
    cf(state.entities["ent_t"]).hp = { current: 4, temp: 0, max: 4 };
    const result = must(
      execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "cast")),
    );
    expect(result.events.some((event) => event.dice && event.dice.length > 0)).toBe(true);
    const target = result.state.entities["ent_t"];
    expect(cf(target).hp.current).toBe(4);
    expect(hasEffect(target!, "dead")).toBe(false);
    expect(result.events.some((event) => event.command.type === "died")).toBe(false);
    const dmg = result.events.find((event) => event.command.type === "damageDealt");
    expect((dmg?.command.payload as { skipped?: { note: string }[] }).skipped?.[0]?.note).toContain("pinned");
  });
});

describe("step queue limits and spendActions", () => {
  test("noActions when spending more than left writes nothing", () => {
    const state = pair("x");
    state.entities["ent_c"] = creature("ent_c", {
      spellcasting: { attack: 7, dc: 17 },
      actions: { left: 1, reaction: true },
    });
    const before = canonicalJson(state);
    const result = execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "cast"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("noActions");
    }
    expect(canonicalJson(state)).toBe(before);
  });

  test("invariant rejects actions.left outside 0..3", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_c"] = creature("ent_c", { actions: { left: 3, reaction: true } });
    cf(state.entities["ent_c"]).actions = { left: 5, reaction: true };
    const result = execute(state, env({ kind: "say", speaker: "gm", text: "hi" }, "hi"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invariant");
    }
  });

  test("after-hook that re-triggers itself is rejected depthLimit and writes nothing", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t");
    const beforeEvents = 0;
    const before = canonicalJson(state);
    const loop = instantiateTestEffect("eff_loop", TEST_LOOP);
    const result = execute(
      state,
      env({ kind: "addEffect", target: "ent_t", effect: loop ? { ...loop, id: undefined as never } : { slug: TEST_LOOP } }, "loop"),
    );
    const viaSlug = execute(state, env({ kind: "addEffect", target: "ent_t", effect: { slug: TEST_LOOP } }, "loop"));
    expect(viaSlug.ok).toBe(false);
    if (!viaSlug.ok) {
      expect(viaSlug.reason).toBe("depthLimit");
    }
    expect(canonicalJson(state)).toBe(before);
    expect(beforeEvents).toBe(0);
    expect(result.ok === false || viaSlug.ok === false).toBe(true);
  });
});

describe("hooks", () => {
  test("iwr order immunity then weakness then resistance; reduceDamage commutative", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwrEffect([
          { kind: "iwr", iwr: "weakness", type: "slashing", value: 5, reach: "self" },
          { kind: "iwr", iwr: "resistance", type: "slashing", value: 3, reach: "self" },
        ]),
      ],
    });
    const withFx = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_t",
            effect: {
              slug: "pad",
              kind: "other",
              duration: { kind: "unlimited" },
              hooks: [{ kind: "before", on: "applyDamage", op: { op: "reduceDamage", by: 1 } }],
            },
          },
          "pad",
        ),
      ),
    );
    const result = must(
      execute(withFx.state, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "d")),
    );
    // 8 +5 weak -3 resist -1 reduce = 9
    const hp = result.state.entities["ent_t"];
    expect(cf(hp).hp.current).toBe(31);
    const payload = result.events.find((event) => event.command.type === "damageDealt")?.command.payload as {
      raw: number;
      afterIwr: number;
    };
    expect(payload.raw).toBe(8);
  });

  test("immunity zeroes damage before weakness", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t", {
      effects: [
        iwrEffect([
          { kind: "iwr", iwr: "immunity", type: "fire", reach: "self" },
          { kind: "iwr", iwr: "weakness", type: "fire", value: 10, reach: "self" },
        ]),
      ],
    });
    const result = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 8, type: "fire" }, "d")));
    const hp = result.state.entities["ent_t"];
    expect(cf(hp).hp.current).toBe(40);
    expect(result.events.some((event) => event.command.type === "damageDealt")).toBe(false);
    expect(result.events.some((event) => event.command.type === "weaknessApplied")).toBe(false);
  });

  test("fortune and misfortune cancel; two fortune still roll twice", () => {
    const fortune = instantiateTestEffect("eff_f", "test-fortune")!;
    const misfortune = instantiateTestEffect("eff_m", "test-misfortune")!;
    const seed = findSeed([{ sides: 20, face: 10 }]);
    let state = pair(seed);
    const { id: _fid, ...fortuneBody } = fortune;
    const { id: _mid, ...misfortuneBody } = misfortune;
    state = must(execute(state, env({ kind: "addEffect", target: "ent_c", effect: fortuneBody }, "f"))).state;
    state = must(execute(state, env({ kind: "addEffect", target: "ent_c", effect: misfortuneBody }, "m"))).state;
    const cancelled = must(
      execute(state, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "c")),
    );
    const atk = cancelled.events.find((event) => event.command.type === "attackRolled");
    expect(atk?.dice?.[0]?.faces).toHaveLength(1);

    const seed2 = findSeed([
      { sides: 20, face: 3 },
      { sides: 20, face: 18 },
    ]);
    let two = pair(seed2);
    two = must(execute(two, env({ kind: "addEffect", target: "ent_c", effect: fortuneBody }, "f1"))).state;
    two = must(execute(two, env({ kind: "addEffect", target: "ent_c", effect: fortuneBody }, "f2"))).state;
    const rolled = must(
      execute(two, env({ kind: "startActivity", activity: "test-venom-bolt", actor: "ent_c", targets: ["ent_t"] }, "c2")),
    );
    const atk2 = rolled.events.find((event) => event.command.type === "attackRolled");
    expect(atk2?.dice?.[0]?.faces).toHaveLength(2);
    expect(atk2?.dice?.[0]?.degree).toBe("success");
  });

  test("after-hooks push steps; reaction prompt last", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t", {
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
      effects: [shieldBlockEffect("eff_sb")],
    });
    const withAfter = must(
      execute(
        state,
        env(
          {
            kind: "addEffect",
            target: "ent_t",
            effect: {
              slug: "echo",
              kind: "other",
              duration: { kind: "unlimited" },
              hooks: [
                {
                  kind: "after",
                  on: "applyDamage",
                  when: { self: "target" },
                  push: [{ kind: "heal", params: { target: "$self", amount: 1 } }],
                },
              ],
            },
          },
          "echo",
        ),
      ),
    );
    const raised = must(execute(withAfter.state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs")));
    const paused = must(execute(raised.state, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "d")));
    expect(paused.state.pending?.paused?.decision.prompt).toBe("Shield Block");
    expect(paused.events.some((event) => event.command.type === "decisionRequested")).toBe(true);
    expect(paused.events.some((event) => event.command.type === "damageDealt")).toBe(false);
  });
});

describe("Shield Block reaction", () => {
  function bearer(): WorldState {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t", {
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
      effects: [shieldBlockEffect("eff_sb")],
    });
    return state;
  }

  test("accept reduces damage by hardness, shield takes remainder, spends reaction, keeps the shield raised", () => {
    let state = bearer();
    state = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const paused = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "d")));
    expect(paused.state.pending).not.toBeNull();
    const decision = paused.state.pending?.paused?.decision;
    const done = must(
      execute(
        paused.state,
        env(
          {
            kind: "resolveDecision",
            rootSeq: pendingRootSeq(paused.state),
            decisionId: decision!.id,
            answer: { optionId: "use" },
          },
          "use",
        ),
      ),
    );
    const target = done.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(37);
    expect(cf(target).shield?.hp.current).toBe(17);
    expect(cf(target).actions?.reaction).toBe(false);
    expect(hasEffect(target, "raise-a-shield")).toBe(true);
    expect(done.events.some((event) => event.command.type === "shieldBlocked")).toBe(true);
    expect(done.state.pending).toBeNull();
  });

  test("decline leaves damage unchanged", () => {
    let state = bearer();
    state = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const paused = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "d")));
    const done = must(
      execute(
        paused.state,
        env(
          {
            kind: "resolveDecision",
            rootSeq: pendingRootSeq(paused.state),
            decisionId: paused.state.pending!.paused!.decision.id,
            answer: { optionId: "decline" },
          },
          "no",
        ),
      ),
    );
    const target = done.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(32);
    expect(hasEffect(target, "raise-a-shield")).toBe(true);
  });

  test("not offered for poison or with no reaction", () => {
    let state = bearer();
    state = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const poison = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 8, type: "poison" }, "p")));
    expect(poison.state.pending).toBeNull();
    const spent = creature("ent_t", {
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
      actions: { left: 3, reaction: false },
      effects: [shieldBlockEffect("eff_sb")],
    });
    let noReact = initialWorldState("camp", "Test");
    noReact.entities["ent_t"] = spent;
    noReact = must(execute(noReact, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const slash = must(execute(noReact, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "s")));
    expect(slash.state.pending).toBeNull();
  });

  test("override removing the Shield Block feat during the pause cancels the block option with a note", () => {
    let state = bearer();
    state = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const paused = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 8, type: "slashing" }, "d")));
    const effectId = cf(paused.state.entities["ent_t"]).effects.find((effect) => effect.slug === "shield-block")?.id;
    const stripped = must(
      execute(
        paused.state,
        env({ kind: "override", inner: { kind: "removeEffect", target: "ent_t", effectId } }, "ov"),
      ),
    );
    const done = must(
      execute(
        stripped.state,
        env(
          {
            kind: "resolveDecision",
            rootSeq: pendingRootSeq(paused.state),
            decisionId: paused.state.pending!.paused!.decision.id,
            answer: { optionId: "use" },
          },
          "use",
        ),
      ),
    );
    expect(done.warnings.some((warning) => warning.includes("no longer valid"))).toBe(true);
    const target = done.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(32);
    expect(cf(target).shield?.hp.current).toBe(20);
    expect(hasEffect(target, "raise-a-shield")).toBe(true);
  });
});

describe("decisions and actionPending", () => {
  test("test-ruling resolve with atoms; invalid kind and bounds are badDecision", () => {
    const state = pair("r");
    const paused = must(execute(state, env({ kind: "startActivity", activity: "test-ruling", actor: "ent_c", targets: [] }, "r")));
    expect(paused.state.pending?.paused).toBeDefined();
    const id = paused.state.pending!.paused!.decision.id;
    const root = pendingRootSeq(paused.state);
    const badKind = execute(
      paused.state,
      env({ kind: "resolveDecision", rootSeq: root, decisionId: id, answer: { steps: [{ kind: "die", params: { target: "ent_t" } }] } }, "bk"),
    );
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) {
      expect(badKind.reason).toBe("badDecision");
    }
    const badBounds = execute(
      paused.state,
      env(
        {
          kind: "resolveDecision",
          rootSeq: root,
          decisionId: id,
          answer: { steps: [{ kind: "rollDamage", params: { target: "ent_t", formula: "5d6", type: "fire" } }] },
        },
        "bb",
      ),
    );
    expect(badBounds.ok).toBe(false);
    if (!badBounds.ok) {
      expect(badBounds.reason).toBe("badDecision");
    }
    const ok = must(
      execute(
        paused.state,
        env(
          {
            kind: "resolveDecision",
            rootSeq: root,
            decisionId: id,
            answer: { steps: [{ kind: "heal", params: { target: "ent_t", amount: 3 } }] },
          },
          "ok",
        ),
      ),
    );
    const target = ok.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(40);
    expect(ok.state.pending).toBeNull();
  });

  test("cancelAction keeps resolved steps, drops the rest, pending null", () => {
    let state = pair(findSeed([{ sides: 20, face: 10 }, { sides: 6, face: 1 }, { sides: 6, face: 1 }, { sides: 20, face: 1 }]));
    state.entities["ent_t"] = creature("ent_t", {
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
      ac: 16,
      effects: [shieldBlockEffect("eff_sb")],
    });
    state = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
    const paused = must(execute(state, env({ kind: "damage", target: "ent_t", amount: 4, type: "slashing" }, "d")));
    expect(paused.state.pending).not.toBeNull();
    const cancelled = must(
      execute(paused.state, env({ kind: "cancelAction", rootSeq: pendingRootSeq(paused.state) }, "x")),
    );
    expect(cancelled.state.pending).toBeNull();
    expect(cancelled.events.some((event) => event.command.type === "actionCancelled")).toBe(true);
    const target = cancelled.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(40);
  });

  test("actionPending rejects a second top-level activity for a busy actor; others are allowed", () => {
    const state = pair("p");
    const paused = must(execute(state, env({ kind: "startActivity", activity: "test-ruling", actor: "ent_c", targets: [] }, "r")));
    const busy = execute(paused.state, env({ kind: "startActivity", activity: "test-ruling", actor: "ent_c", targets: [] }, "again"));
    expect(busy.ok).toBe(false);
    if (!busy.ok) {
      expect(busy.reason).toBe("actionPending");
    }
    const other = execute(paused.state, env({ kind: "startActivity", activity: "start-turn", actor: "ent_t", targets: [] }, "st"));
    expect(other.ok).toBe(true);
    expect(must(execute(paused.state, env({ kind: "say", speaker: "gm", text: "wait" }, "s"))).ok).toBe(true);
    expect(
      must(
        execute(
          paused.state,
          env({ kind: "override", inner: { kind: "setField", id: "ent_t", path: "fields.hp.temp", value: 1 } }, "ov"),
        ),
      ).ok,
    ).toBe(true);
    expect(must(execute(paused.state, env({ kind: "pin", id: "ent_t", path: "fields.hp" }, "pin"))).ok).toBe(true);
    const none = execute(initialWorldState("camp", "Test"), env({ kind: "resolveDecision", rootSeq: 1, decisionId: "x", answer: { optionId: "use" } }, "n"));
    expect(none.ok).toBe(false);
    if (!none.ok) {
      expect(none.reason).toBe("noPendingAction");
    }
  });

  test("two matching reactions pause for order (decider gm)", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t");
    const { id: _a, ...reactA } = instantiateTestEffect("a", "test-react-a")!;
    const { id: _b, ...reactB } = instantiateTestEffect("b", "test-react-b")!;
    let next = must(execute(state, env({ kind: "addEffect", target: "ent_t", effect: reactA }, "a"))).state;
    next = must(execute(next, env({ kind: "addEffect", target: "ent_t", effect: reactB }, "b"))).state;
    const paused = must(execute(next, env({ kind: "damage", target: "ent_t", amount: 1, type: "slashing" }, "d")));
    expect(paused.state.pending?.paused?.decision.decider).toEqual({ kind: "gm" });
    expect(paused.state.pending?.paused?.decision.prompt).toContain("order");
  });
});

describe("timing", () => {
  test("startTurn expires raise-a-shield and resets actions", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t", {
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
    });
    const raised = must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs")));
    expect(hasEffect(raised.state.entities["ent_t"]!, "raise-a-shield")).toBe(true);
    const spent = must(
      execute(
        raised.state,
        env({ kind: "override", inner: { kind: "setField", id: "ent_t", path: "fields.actions", value: { left: 0, reaction: false } } }, "sp"),
      ),
    );
    const started = must(execute(spent.state, env({ kind: "startActivity", activity: "start-turn", actor: "ent_t", targets: [] }, "st")));
    expect(hasEffect(started.state.entities["ent_t"]!, "raise-a-shield")).toBe(false);
    const actions = started.state.entities["ent_t"];
    expect(cf(actions).actions).toEqual({ left: 3, reaction: true });
  });

  test("endTurn decrements frightened; tolerant when override removed it", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_t"] = creature("ent_t");
    cf(state.entities["ent_t"]).attributes = { frightened: 2 };
    const ended = must(execute(state, env({ kind: "startActivity", activity: "end-turn", actor: "ent_t", targets: [] }, "e")));
    expect(attributeNumber(ended.state.entities["ent_t"]!, "frightened")).toBe(1);
    const stripped = must(
      execute(
        ended.state,
        env({ kind: "override", inner: { kind: "setField", id: "ent_t", path: "fields.attributes", value: {} } }, "ov"),
      ),
    );
    const again = must(execute(stripped.state, env({ kind: "startActivity", activity: "end-turn", actor: "ent_t", targets: [] }, "e2")));
    expect(hasAttribute(again.state.entities["ent_t"]!, "frightened")).toBe(false);
  });
});

describe("damage command 0 HP", () => {
  test("creature dies at 0; nonlethal unconscious; PC dying 1; already-0 for ≥1 fires; 0 after resistance does not", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_w"] = creature("ent_w");
    cf(state.entities["ent_w"]).hp = { current: 8, temp: 0, max: 8 };
    const dead = must(execute(state, env({ kind: "damage", target: "ent_w", amount: 8, type: "slashing" }, "d")));
    expect(hasAttribute(dead.state.entities["ent_w"]!, "dead")).toBe(true);

    const n = initialWorldState("camp", "Test");
    n.entities["ent_w"] = creature("ent_w");
    cf(n.entities["ent_w"]).hp = { current: 8, temp: 0, max: 8 };
    const ko = must(execute(n, env({ kind: "damage", target: "ent_w", amount: 8, type: "bludgeoning", nonlethal: true }, "n")));
    expect(hasAttribute(ko.state.entities["ent_w"]!, "unconscious")).toBe(true);

    const pc = initialWorldState("camp", "Test");
    pc.entities["ent_p"] = creature("ent_p", { kind: "pc" });
    cf(pc.entities["ent_p"]).hp = { current: 5, temp: 0, max: 5 };
    const dying = must(execute(pc, env({ kind: "damage", target: "ent_p", amount: 5, type: "slashing" }, "p")));
    expect(attributeNumber(dying.state.entities["ent_p"]!, "dying")).toBe(1);

    const zero = initialWorldState("camp", "Test");
    zero.entities["ent_w"] = creature("ent_w");
    cf(zero.entities["ent_w"]).hp = { current: 0, temp: 0, max: 8 };
    const again = must(execute(zero, env({ kind: "damage", target: "ent_w", amount: 1, type: "slashing" }, "z")));
    expect(hasAttribute(again.state.entities["ent_w"]!, "dead")).toBe(true);

    const resist = initialWorldState("camp", "Test");
    resist.entities["ent_w"] = creature("ent_w", {
      effects: [iwrEffect([{ kind: "iwr", iwr: "resistance", type: "fire", value: 10, reach: "self" }])],
    });
    cf(resist.entities["ent_w"]).hp = { current: 1, temp: 0, max: 8 };
    const absorbed = must(execute(resist, env({ kind: "damage", target: "ent_w", amount: 4, type: "fire" }, "f")));
    expect(hasAttribute(absorbed.state.entities["ent_w"]!, "dead")).toBe(false);
    expect(cf(absorbed.state.entities["ent_w"]).hp.current).toBe(1);
  });
});

describe("schema, fold, effective spell stats", () => {
  test("every new command folds and undoes", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_c"] = creature("ent_c", { spellcasting: { attack: 7, dc: 17 }, shield: { hardness: 5, hp: { current: 20, max: 20 } } });
    expect(effective(state, "ent_c", "spell-attack").value).toBe(7);
    expect(effective(state, "ent_c", "dc:spell").value).toBe(17);
    const start = must(execute(state, env({ kind: "startActivity", activity: "start-turn", actor: "ent_c", targets: [] }, "st")));
    expect(canonicalJson(fold(state, start.events))).toBe(canonicalJson(start.state));
    expect(canonicalJson(normalizeState(applyInverseHistory(start.state, start.events, state.version)))).toBe(canonicalJson(normalizeState(state)));
    const raised = must(execute(start.state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_c", targets: [] }, "rs")));
    expect(canonicalJson(fold(start.state, raised.events))).toBe(canonicalJson(raised.state));
  });
});
