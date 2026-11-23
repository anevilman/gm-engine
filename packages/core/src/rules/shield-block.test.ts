import { describe, expect, test } from "bun:test";
import handAuthored from "../../../content/data/hand-authored.json" with { type: "json" };
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { legalCommands } from "../legal.ts";
import { hasAttribute, hasEffect } from "../location.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, EffectInstance, Entity, Hook, WorldState } from "../types.ts";
import { pendingRootSeq } from "./activity-def.ts";
import { raiseAShieldEffect } from "./core/raise-a-shield.ts";
import { shieldBlockEffect } from "./core/shield-block.ts";
import { effective } from "./effective.ts";
import { seedRng } from "./rng.ts";
import { findSeed } from "./scripted-seed.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return { cmdId, source: "player", actor: { kind: "player", playerId: "local" }, visibility: "all", command };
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

function creature(id: string, extra: Partial<CreatureFields> = {}): Entity {
  return {
    id,
    name: id,
    kind: "creature",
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
      perception: 0,
      saves: { fortitude: 0, reflex: 0, will: 0 },
      speed: 25,
      skills: {},
      strikes: extra.strikes ?? [],
      effects: extra.effects ?? [],
      attributes: extra.attributes ?? {},
      ...(extra.shield ? { shield: extra.shield } : {}),
      ...(extra.actions ? { actions: extra.actions } : {}),
    },
  };
}

function iwr(hooks: Hook[]): EffectInstance {
  return { id: "eff_iwr", slug: "iwr", kind: "other", duration: { kind: "unlimited" }, hooks };
}

const steel = { name: "steel shield", hardness: 5, bt: 10, hp: { current: 20, max: 20 } };

function world(withFeat: boolean, shield: CreatureFields["shield"] = steel, effects: EffectInstance[] = []): WorldState {
  const state = initialWorldState("camp", "Shield");
  state.entities["ent_t"] = creature("ent_t", {
    shield,
    effects: [...(withFeat ? [shieldBlockEffect("eff_sb")] : []), ...effects],
  });
  return state;
}

function raise(state: WorldState): WorldState {
  return must(execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"))).state;
}

function damage(state: WorldState, amount: number, type: string) {
  return must(execute(state, env({ kind: "damage", target: "ent_t", amount, type }, "d")));
}

function use(paused: Extract<CommandResult, { ok: true }>) {
  const decision = paused.state.pending?.paused?.decision;
  if (!decision) {
    throw new Error("expected a decision");
  }
  return must(
    execute(
      paused.state,
      env(
        { kind: "resolveDecision", rootSeq: pendingRootSeq(paused.state), decisionId: decision.id, answer: { optionId: "use" } },
        "use",
      ),
    ),
  );
}

function shieldEvents(result: Extract<CommandResult, { ok: true }>): Record<string, unknown>[] {
  return result.events
    .filter((event) => event.command.type === "shieldBlocked")
    .map((event) => event.command.payload as Record<string, unknown>);
}

describe("Shield Block", () => {
  test("the hand-authored fighter carries the feat and a steel shield", () => {
    const row = (handAuthored as { templates: { id: string; data: Record<string, unknown> }[] }).templates.find((item) => item.id === "fighter");
    const effect = shieldBlockEffect("eff_shield-block");
    expect(row?.data["shield"]).toMatchObject({ name: "steel shield", hardness: 5, bt: 10 });
    expect(row?.data["effects"]).toEqual([{ ...effect, id: "eff_shield-block" }]);
    const spawned = must(
      execute(initialWorldState("camp", "Fighter"), env({ kind: "spawnEntity", from: { templateId: "fighter" }, at: { kind: "map", mapId: "world" } }, "f")),
    );
    const fighter = cf(spawned.state.entities["ent_f"]);
    expect(fighter.effects.some((effectRow) => effectRow.slug === "shield-block")).toBe(true);
    expect(legalCommands(spawned.state, "ent_f").some((command) => command.activity === "raise-a-shield")).toBe(true);
  });

  test("without the feat, raising a shield does not offer the reaction", () => {
    const paused = damage(raise(world(false)), 8, "slashing");
    expect(paused.state.pending).toBeNull();
    expect(cf(paused.state.entities["ent_t"]).hp.current).toBe(32);
    expect(hasEffect(paused.state.entities["ent_t"]!, "raise-a-shield")).toBe(true);
  });

  test("with the feat and a raised shield, hardness reduces damage once and the shield stays raised", () => {
    const paused = damage(raise(world(true)), 8, "slashing");
    expect(paused.state.pending?.paused?.decision.prompt).toBe("Shield Block");
    expect(paused.state.pending?.paused?.decision.rulesText).toContain("Hardness");
    const done = use(paused);
    const target = done.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(37);
    expect(cf(target).shield?.hp.current).toBe(17);
    expect(hasEffect(target, "raise-a-shield")).toBe(true);
    expect(cf(target).actions?.reaction).toBe(false);
    expect(effective(done.state, "ent_t", "ac").value).toBe(18);
    expect(shieldEvents(done)[0]).toMatchObject({ shield: "steel shield", hardness: 5, absorbed: 5, damage: 3 });
    expect(canonicalJson(fold(paused.state, done.events))).toBe(canonicalJson(done.state));
  });

  test("a broken or destroyed shield cannot be raised, grants no AC, and does not offer the reaction", () => {
    const broken = world(true, { name: "steel shield", hardness: 5, bt: 10, hp: { current: 10, max: 20 } });
    expect(legalCommands(broken, "ent_t").some((command) => command.activity === "raise-a-shield")).toBe(false);
    const rejected = execute(broken, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"));
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.reason).toBe("invariant");
      expect(rejected.detail).toBe("shield broken");
    }
    const { id: _id, ...body } = raiseAShieldEffect("tmp", "ent_t");
    const forced = must(execute(broken, env({ kind: "addEffect", target: "ent_t", effect: body }, "fx")));
    expect(effective(forced.state, "ent_t", "ac").value).toBe(16);
    expect(damage(forced.state, 8, "slashing").state.pending).toBeNull();

    const marked = world(true, steel, []);
    marked.entities["ent_t"] = creature("ent_t", {
      shield: steel,
      effects: [shieldBlockEffect("eff_sb")],
      attributes: { "shield-broken": true },
    });
    const markedReject = execute(marked, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "br"));
    expect(markedReject.ok).toBe(false);

    const destroyed = world(true, { name: "steel shield", hardness: 5, bt: 10, hp: { current: 0, max: 20 } });
    const gone = execute(destroyed, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "ds"));
    expect(gone.ok).toBe(false);
    if (!gone.ok) {
      expect(gone.detail).toBe("shield destroyed");
    }
  });

  test("blocking to 0 HP breaks and destroys the shield", () => {
    const state = raise(world(true, { name: "buckler", hardness: 2, bt: 2, hp: { current: 4, max: 4 } }));
    const done = use(damage(state, 8, "bludgeoning"));
    const target = done.state.entities["ent_t"]!;
    expect(cf(target).hp.current).toBe(34);
    expect(cf(target).shield?.hp.current).toBe(0);
    expect(hasAttribute(target, "shield-broken")).toBe(true);
    expect(hasAttribute(target, "shield-destroyed")).toBe(true);
    expect(hasEffect(target, "raise-a-shield")).toBe(true);
    expect(effective(done.state, "ent_t", "ac").value).toBe(16);
    expect(shieldEvents(done)[0]).toMatchObject({ shield: "buckler", hardness: 2, absorbed: 2, damage: 6 });
  });

  test("weakness applies before hardness and resistance after it; immunity spends neither", () => {
    const weak = raise(
      world(true, steel, [iwr([{ kind: "iwr", iwr: "weakness", type: "slashing", value: 2, reach: "self" }])]),
    );
    const weakened = use(damage(weak, 8, "slashing"));
    expect(cf(weakened.state.entities["ent_t"]).hp.current).toBe(35);
    expect(cf(weakened.state.entities["ent_t"]).shield?.hp.current).toBe(15);

    const resist = raise(
      world(true, steel, [iwr([{ kind: "iwr", iwr: "resistance", type: "slashing", value: 3, reach: "self" }])]),
    );
    const resisted = use(damage(resist, 10, "slashing"));
    expect(cf(resisted.state.entities["ent_t"]).hp.current).toBe(38);
    expect(cf(resisted.state.entities["ent_t"]).shield?.hp.current).toBe(15);
    expect(shieldEvents(resisted)[0]).toMatchObject({ absorbed: 5, damage: 5 });

    const immune = raise(
      world(true, steel, [iwr([{ kind: "iwr", iwr: "immunity", type: "slashing", reach: "self" }])]),
    );
    const skipped = use(damage(immune, 8, "slashing"));
    expect(cf(skipped.state.entities["ent_t"]).hp.current).toBe(40);
    expect(cf(skipped.state.entities["ent_t"]).shield?.hp.current).toBe(20);
    expect(shieldEvents(skipped)).toEqual([]);
    expect(cf(skipped.state.entities["ent_t"]).actions?.reaction).toBe(false);
  });

  test("one strike spends one hardness pool across damage instances", () => {
    const state = initialWorldState("camp", "Pool");
    state.rng = seedRng(findSeed([{ sides: 20, face: 15 }, { sides: 4, face: 4 }, { sides: 4, face: 4 }]));
    state.entities["ent_a"] = creature("ent_a", {
      strikes: [
        {
          id: "axe",
          name: "Axe",
          kind: "melee",
          attackBonus: 0,
          damage: [
            { dice: "1d4", type: "slashing" },
            { dice: "1d4", type: "slashing" },
          ],
          traits: [],
        },
      ],
    });
    state.entities["ent_t"] = creature("ent_t", { ac: 10, shield: steel, effects: [shieldBlockEffect("eff_sb")] });
    const raised = raise(state);
    const paused = must(
      execute(
        raised,
        env({ kind: "startActivity", activity: "strike", actor: "ent_a", targets: ["ent_t"], params: { weapon: "axe" } }, "s"),
      ),
    );
    expect(paused.state.pending?.paused?.decision.prompt).toBe("Shield Block");
    const done = use(paused);
    expect(shieldEvents(done)).toEqual([
      expect.objectContaining({ hardness: 5, absorbed: 4, damage: 0 }),
      expect.objectContaining({ hardness: 5, absorbed: 1, damage: 3 }),
    ]);
    expect(cf(done.state.entities["ent_t"]).hp.current).toBe(37);
    expect(cf(done.state.entities["ent_t"]).shield?.hp.current).toBe(17);
    expect(canonicalJson(fold(paused.state, done.events))).toBe(canonicalJson(done.state));
  });

  test("a listed Raise a Shield is accepted by execute", () => {
    const state = world(true);
    const offered = legalCommands(state, "ent_t").filter((command) => command.activity === "raise-a-shield");
    expect(offered).toHaveLength(1);
    const played = execute(state, env({ kind: "startActivity", activity: "raise-a-shield", actor: "ent_t", targets: [] }, "rs"));
    expect(played.ok).toBe(true);
  });
});
