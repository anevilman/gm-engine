import { describe, expect, test } from "bun:test";
import { canonicalJson } from "../canonical.ts";
import { applyDamage, execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { attributeNumber, hasAttribute, isCreature } from "../location.ts";
import { seedRng } from "./rng.ts";
import { findSeed } from "./scripted-seed.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, Entity, WorldState } from "../types.ts";
import { effective } from "./effective.ts";
import { hasTag } from "./hooks.ts";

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

function seed(state: WorldState, sequence: { sides: number; face: number }[]): WorldState {
  return { ...state, rng: seedRng(findSeed(sequence)) };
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
      from: { templateId },
      at,
      ...(opts.name ? { name: opts.name } : {}),
      ...(opts.side ? { side: opts.side } : {}),
    },
    cmdId,
  );
  return { state: next.state, id: `ent_${cmdId}` };
}

function attrs(state: WorldState, id: string, value: Record<string, number | boolean>, cmdId: string): WorldState {
  return run(state, { kind: "override", inner: { kind: "setField", id, path: "fields.attributes", value } }, cmdId).state;
}

describe("M5 one combat", () => {
  test("fighter beats two goblins and the log folds back to the same state", () => {
    const made = grid(initialWorldState("camp", "M5"));
    const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 1, y: 0, name: "Fighter", side: "a" });
    expect(fighter.state.entities[fighter.id]?.kind).toBe("pc");
    const g1 = spawn(fighter.state, "g1", "goblin-warrior", made.mapId, { x: 0, y: 0, name: "Goblin A", side: "b" });
    const g2 = spawn(g1.state, "g2", "goblin-warrior", made.mapId, { x: 2, y: 0, name: "Goblin B", side: "b" });
    const seeded = { ...g2.state, rng: seedRng("s50") };
    const started = run(seeded, { kind: "startEncounter", mapId: made.mapId, participants: [fighter.id, g1.id, g2.id] }, "enc");
    expect(started.state.encounter?.order[0]).toBe(fighter.id);
    const first = run(
      started.state,
      { kind: "startActivity", activity: "strike", actor: fighter.id, targets: [g1.id], params: { weapon: "longsword" } },
      "s1",
    );
    expect(hasAttribute(first.state.entities[g1.id]!, "dead")).toBe(true);
    expect(first.state.encounter).not.toBeNull();
    const second = run(
      first.state,
      { kind: "startActivity", activity: "strike", actor: fighter.id, targets: [g2.id], params: { weapon: "longsword" } },
      "s2",
    );
    expect(hasAttribute(second.state.entities[g2.id]!, "dead")).toBe(true);
    expect(second.state.encounter).toBeNull();
    const events = [...started.events, ...first.events, ...second.events];
    expect(canonicalJson(fold(seeded, events))).toBe(canonicalJson(second.state));
  });

  test("a slashing Strike against a skeleton guard applies resistance", () => {
    let state = initialWorldState("camp", "M5");
    const fighter = spawn(state, "f", "fighter", "world", { name: "Fighter" });
    const skeleton = spawn(fighter.state, "sk", "skeleton-guard", "world", { name: "Skeleton" });
    state = skeleton.state;
    const hooks = cf(state.entities[skeleton.id]).effects.find((effect) => effect.slug === "iwr")?.hooks ?? [];
    expect(hooks).toContainEqual({ kind: "iwr", iwr: "resistance", type: "slashing", value: 5, reach: "self" });
    expect(cf(state.entities[skeleton.id]).hp.max).toBe(4);
    state = seed(state, [
      { sides: 20, face: 12 },
      { sides: 8, face: 1 },
      { sides: 20, face: 16 },
      { sides: 8, face: 6 },
    ]);
    const glance = run(
      state,
      { kind: "startActivity", activity: "strike", actor: fighter.id, targets: [skeleton.id], params: { weapon: "longsword" } },
      "gl",
    );
    const glanced = glance.events.find((event) => event.command.type === "damageDealt")?.command.payload as {
      raw?: number;
      afterIwr?: number;
    };
    expect(glanced.raw).toBe(5);
    expect(glanced.afterIwr).toBe(0);
    expect(cf(glance.state.entities[skeleton.id]).hp.current).toBe(4);
    expect(hasAttribute(glance.state.entities[skeleton.id]!, "dead")).toBe(false);
    const kill = run(
      glance.state,
      { kind: "startActivity", activity: "strike", actor: fighter.id, targets: [skeleton.id], params: { weapon: "longsword" } },
      "kl",
    );
    const killed = kill.events.find((event) => event.command.type === "damageDealt")?.command.payload as { raw?: number; afterIwr?: number };
    expect(killed.raw).toBe(10);
    expect(killed.afterIwr).toBe(5);
    expect(hasAttribute(kill.state.entities[skeleton.id]!, "dead")).toBe(true);
  });

  test("killEntity mid-fight removes the creature and ends combat", () => {
    const made = grid(initialWorldState("camp", "M5"));
    const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 0, y: 0, side: "a" });
    const goblin = spawn(fighter.state, "g", "goblin-warrior", made.mapId, { x: 1, y: 0, side: "b" });
    const started = run(
      seed(goblin.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [fighter.id, goblin.id] },
      "enc",
    );
    const killed = run(started.state, { kind: "killEntity", id: goblin.id }, "kill");
    expect(hasAttribute(killed.state.entities[goblin.id]!, "dead")).toBe(true);
    expect(killed.state.encounter?.order ?? []).not.toContain(goblin.id);
    expect(killed.state.encounter).toBeNull();
  });

  test("a nonlethal knockout of the last enemy ends the encounter", () => {
    const made = grid(initialWorldState("camp", "M5"));
    const fighter = spawn(made.state, "fko", "fighter", made.mapId, { x: 0, y: 0, side: "a" });
    const goblin = spawn(fighter.state, "gko", "goblin-warrior", made.mapId, { x: 1, y: 0, side: "b" });
    const started = run(
      seed(goblin.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [fighter.id, goblin.id] },
      "encko",
    );
    expect(started.state.encounter).not.toBeNull();
    const ko = must(applyDamage(started.state, goblin.id, { amount: 8, nonlethal: true }));
    expect(hasAttribute(ko.state.entities[goblin.id]!, "unconscious")).toBe(true);
    expect(hasAttribute(ko.state.entities[goblin.id]!, "dead")).toBe(false);
    expect(hasAttribute(ko.state.entities[goblin.id]!, "dying")).toBe(false);
    expect(hasTag(ko.state, goblin.id, "out-of-turn-order")).toBe(false);
    expect(hasTag(ko.state, goblin.id, "no-occupancy")).toBe(false);
    expect(ko.state.encounter).toBeNull();
    expect(ko.events.some((event) => event.command.type === "encounterEnded")).toBe(true);

    const other = spawn(goblin.state, "gko2", "goblin-warrior", made.mapId, { x: 2, y: 0, side: "b" });
    const wider = run(
      seed(other.state, [
        { sides: 20, face: 12 },
        { sides: 20, face: 8 },
        { sides: 20, face: 4 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [fighter.id, goblin.id, other.id] },
      "encko2",
    );
    const partial = must(applyDamage(wider.state, goblin.id, { amount: 8, nonlethal: true }));
    expect(hasAttribute(partial.state.entities[goblin.id]!, "unconscious")).toBe(true);
    expect(hasTag(partial.state, goblin.id, "out-of-turn-order")).toBe(false);
    expect(partial.state.encounter?.order).toContain(goblin.id);
    expect(partial.state.encounter).not.toBeNull();
  });

  test("nonlethal damage knocks out, a crit drops a PC to dying 2, and healing wakes them", () => {
    const state = initialWorldState("camp", "M5");
    const goblin = spawn(state, "g", "goblin-warrior", "world");
    const ko = must(applyDamage(goblin.state, goblin.id, { amount: 8, nonlethal: true }));
    expect(hasAttribute(ko.state.entities[goblin.id]!, "unconscious")).toBe(true);
    expect(hasAttribute(ko.state.entities[goblin.id]!, "dead")).toBe(false);
    expect(hasAttribute(ko.state.entities[goblin.id]!, "dying")).toBe(false);

    const fighter = spawn(initialWorldState("camp", "M5"), "f", "fighter", "world");
    const pcKo = must(applyDamage(fighter.state, fighter.id, { amount: 30, nonlethal: true }));
    expect(hasAttribute(pcKo.state.entities[fighter.id]!, "unconscious")).toBe(true);
    expect(attributeNumber(pcKo.state.entities[fighter.id]!, "dying")).toBe(0);
    expect(hasAttribute(pcKo.state.entities[fighter.id]!, "dead")).toBe(false);

    const crit = must(applyDamage(fighter.state, fighter.id, { amount: 30, crit: true }));
    expect(attributeNumber(crit.state.entities[fighter.id]!, "dying")).toBe(2);
    expect(hasAttribute(crit.state.entities[fighter.id]!, "unconscious")).toBe(true);
    const healed = run(crit.state, { kind: "heal", target: fighter.id, amount: 5 }, "heal");
    expect(cf(healed.state.entities[fighter.id]).hp.current).toBe(5);
    expect(hasAttribute(healed.state.entities[fighter.id]!, "dying")).toBe(false);
    expect(hasAttribute(healed.state.entities[fighter.id]!, "unconscious")).toBe(false);
    expect(attributeNumber(healed.state.entities[fighter.id]!, "wounded")).toBe(1);

    const zeroed = run(
      fighter.state,
      { kind: "override", inner: { kind: "setField", id: fighter.id, path: "fields.hp.current", value: 0 } },
      "z",
    );
    expect(cf(zeroed.state.entities[fighter.id]).hp.current).toBe(0);
    expect(hasAttribute(zeroed.state.entities[fighter.id]!, "dying")).toBe(false);
    expect(hasAttribute(zeroed.state.entities[fighter.id]!, "dead")).toBe(false);
  });

  test("a nonlethal Strike takes −2 unless the weapon is already nonlethal", () => {
    const fighter = spawn(initialWorldState("camp", "M5"), "f", "fighter", "world");
    const goblin = spawn(fighter.state, "g", "goblin-warrior", "world");
    const seeded = seed(goblin.state, [
      { sides: 20, face: 12 },
      { sides: 8, face: 2 },
    ]);
    const soft = run(
      seeded,
      {
        kind: "startActivity",
        activity: "strike",
        actor: fighter.id,
        targets: [goblin.id],
        params: { weapon: "longsword", nonlethal: true },
      },
      "nl",
    );
    const roll = soft.events.find((event) => event.command.type === "attackRolled")?.command.payload as {
      roll?: { modifiers?: { slug: string; value: number }[] };
    };
    expect(roll.roll?.modifiers?.some((mod) => mod.slug === "nonlethal" && mod.value === -2)).toBe(true);
    expect(hasAttribute(soft.state.entities[goblin.id]!, "unconscious")).toBe(true);
    expect(hasAttribute(soft.state.entities[goblin.id]!, "dead")).toBe(false);

    const fist = run(
      seed(goblin.state, [
        { sides: 20, face: 12 },
        { sides: 4, face: 2 },
      ]),
      {
        kind: "startActivity",
        activity: "strike",
        actor: fighter.id,
        targets: [goblin.id],
        params: { weapon: "fist", nonlethal: true },
      },
      "fist",
    );
    const fistRoll = fist.events.find((event) => event.command.type === "attackRolled")?.command.payload as {
      roll?: { modifiers?: { slug: string; value: number }[] };
    };
    expect(fistRoll.roll?.modifiers?.some((mod) => mod.slug === "nonlethal")).toBe(false);
  });

  test("recovery checks change dying, and healing is not required to remove it", () => {
    const fighter = spawn(initialWorldState("camp", "M5"), "f", "fighter", "world");
    const down = attrs(
      run(fighter.state, { kind: "override", inner: { kind: "setField", id: fighter.id, path: "fields.hp.current", value: 0 } }, "hp").state,
      fighter.id,
      { dying: 1, unconscious: true },
      "dy",
    );
    const success = run(
      seed(down, [{ sides: 20, face: 11 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "ok",
    );
    expect(hasAttribute(success.state.entities[fighter.id]!, "dying")).toBe(false);
    expect(attributeNumber(success.state.entities[fighter.id]!, "wounded")).toBe(1);
    expect(hasAttribute(success.state.entities[fighter.id]!, "unconscious")).toBe(true);
    expect(cf(success.state.entities[fighter.id]).hp.current).toBe(0);

    const critDown = attrs(down, fighter.id, { dying: 1, unconscious: true }, "dyc");
    const crit = run(
      seed(critDown, [{ sides: 20, face: 20 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "crit",
    );
    expect(hasAttribute(crit.state.entities[fighter.id]!, "dying")).toBe(false);
    expect(attributeNumber(crit.state.entities[fighter.id]!, "wounded")).toBe(1);

    const fail = run(
      seed(down, [{ sides: 20, face: 10 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "fail",
    );
    expect(attributeNumber(fail.state.entities[fighter.id]!, "dying")).toBe(2);

    const critFail = run(
      seed(down, [{ sides: 20, face: 1 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "cf",
    );
    expect(attributeNumber(critFail.state.entities[fighter.id]!, "dying")).toBe(3);

    const nearDeath = attrs(down, fighter.id, { dying: 3, unconscious: true }, "nd");
    const dead = run(
      seed(nearDeath, [{ sides: 20, face: 1 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "dead",
    );
    expect(hasAttribute(dead.state.entities[fighter.id]!, "dead")).toBe(true);
  });

  test("a frightened 2 dying creature's recovery check is the raw d20", () => {
    const fighter = spawn(initialWorldState("camp", "M5"), "f", "fighter", "world");
    const down = attrs(
      run(fighter.state, { kind: "override", inner: { kind: "setField", id: fighter.id, path: "fields.hp.current", value: 0 } }, "hp").state,
      fighter.id,
      { dying: 1, unconscious: true, frightened: 2 },
      "fr",
    );
    expect(effective(down, fighter.id, "fortitude").value).toBe(5);
    expect(effective(down, fighter.id, "flat").applied).toEqual([]);
    const rolled = run(
      seed(down, [{ sides: 20, face: 11 }]),
      { kind: "startActivity", activity: "start-turn", actor: fighter.id, targets: [] },
      "rec",
    );
    const save = rolled.events.find((event) => event.command.type === "saveRolled")?.command.payload as {
      roll?: { total?: number; dc?: number; degree?: string; modifiers?: { slug: string; value: number }[] };
    };
    expect(save.roll?.total).toBe(11);
    expect(save.roll?.dc).toBe(11);
    expect(save.roll?.degree).toBe("success");
    expect(save.roll?.modifiers?.some((mod) => mod.slug === "frightened" || mod.value !== 0)).toBe(false);
    expect(hasAttribute(rolled.state.entities[fighter.id]!, "dying")).toBe(false);
    expect(attributeNumber(rolled.state.entities[fighter.id]!, "frightened")).toBe(2);
  });

  test("frightened penalizes checks and DCs, then falls by 1, and an override removal stays gone", () => {
    const fighter = spawn(initialWorldState("camp", "M5"), "f", "fighter", "world");
    const scared = attrs(fighter.state, fighter.id, { frightened: 2 }, "fr");
    expect(effective(scared, fighter.id, "perception").value).toBe(2);
    expect(effective(scared, fighter.id, "ac").value).toBe(16);
    expect(effective(scared, fighter.id, "dc:fortitude").value).toBe(15);
    const ended = run(scared, { kind: "startActivity", activity: "end-turn", actor: fighter.id, targets: [] }, "e1");
    expect(attributeNumber(ended.state.entities[fighter.id]!, "frightened")).toBe(1);
    const cleared = attrs(ended.state, fighter.id, {}, "clr");
    const again = run(cleared, { kind: "startActivity", activity: "end-turn", actor: fighter.id, targets: [] }, "e2");
    expect(hasAttribute(again.state.entities[fighter.id]!, "frightened")).toBe(false);
    const once = attrs(fighter.state, fighter.id, { frightened: 1 }, "one");
    const gone = run(once, { kind: "startActivity", activity: "end-turn", actor: fighter.id, targets: [] }, "e3");
    expect(hasAttribute(gone.state.entities[fighter.id]!, "frightened")).toBe(false);
  });

  test("Stand and Drop Prone, and End Turn from the wrong creature is notYourTurn", () => {
    const made = grid(initialWorldState("camp", "M5"));
    const fighter = spawn(made.state, "f", "fighter", made.mapId, { x: 0, y: 0, side: "a" });
    const goblin = spawn(fighter.state, "g", "goblin-warrior", made.mapId, { x: 1, y: 0, side: "b" });
    const dropped = run(goblin.state, { kind: "startActivity", activity: "drop-prone", actor: fighter.id, targets: [] }, "dp");
    expect(hasAttribute(dropped.state.entities[fighter.id]!, "prone")).toBe(true);
    const stride = execute(
      dropped.state,
      env({ kind: "startActivity", activity: "stride", actor: fighter.id, targets: [], params: { x: 2, y: 0 } }, "st"),
    );
    expect(stride.ok).toBe(false);
    const stood = run(dropped.state, { kind: "startActivity", activity: "stand", actor: fighter.id, targets: [] }, "up");
    expect(hasAttribute(stood.state.entities[fighter.id]!, "prone")).toBe(false);

    const started = run(
      seed(goblin.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 4 },
      ]),
      { kind: "startEncounter", mapId: made.mapId, participants: [fighter.id, goblin.id] },
      "enc",
    );
    expect(started.state.encounter?.order[0]).toBe(fighter.id);
    const stolen = execute(
      started.state,
      env({ kind: "startActivity", activity: "end-turn", actor: goblin.id, targets: [] }, "bad"),
    );
    expect(stolen.ok).toBe(false);
    if (!stolen.ok) {
      expect(stolen.reason).toBe("notYourTurn");
    }
  });
});
