import type { Degree, Step, StepKind } from "../types.ts";
import type { ActivityView, RunResult } from "./activity-def.ts";

function withAs(step: Step, extra?: { as?: string }): Step {
  if (extra?.as) {
    return { ...step, as: extra.as };
  }
  return step;
}

export function spendActions(who: string, n: number, extra?: { as?: string }): Step {
  return withAs({ kind: "spendActions", params: { who, n } }, extra);
}

export function attackRoll(
  who: string,
  target: string,
  extra?: { as?: string; stat?: string; dc?: "ac" | number; traits?: string[]; nonlethal?: boolean },
): Step {
  const params: Record<string, unknown> = {
    who,
    stat: extra?.stat ?? "attack-roll",
    vs: { target, dc: extra?.dc ?? "ac" },
  };
  if (extra?.traits !== undefined) {
    params["traits"] = extra.traits;
  }
  if (extra?.nonlethal === true) {
    params["nonlethal"] = true;
  }
  return withAs({ kind: "attackRoll", params }, extra);
}

export function rollInitiative(who: string, extra?: { as?: string; stat?: string }): Step {
  return withAs({ kind: "rollInitiative", params: { who, stat: extra?.stat ?? "perception" } }, extra);
}

export function savingThrow(
  who: string,
  extra: { stat: string; dc: number | string; as?: string; label?: string },
): Step {
  const params: Record<string, unknown> = { who, stat: extra.stat, dc: extra.dc };
  if (extra.label !== undefined) {
    params["label"] = extra.label;
  }
  return withAs({ kind: "savingThrow", params }, extra);
}

export function rollDamage(
  target: string,
  formula: string,
  extra?: { as?: string; type?: string; double?: boolean; nonlethal?: boolean; amount?: number },
): Step {
  const params: Record<string, unknown> = { target, formula };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  if (extra?.double === true) {
    params["double"] = true;
  }
  if (extra?.nonlethal === true) {
    params["nonlethal"] = true;
  }
  if (extra?.amount !== undefined) {
    params["amount"] = extra.amount;
  }
  return withAs({ kind: "rollDamage", params }, extra);
}

export function applyImmunity(target: string, amount: number, extra?: { as?: string; type?: string }): Step {
  const params: Record<string, unknown> = { target, amount };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  return withAs({ kind: "applyImmunity", params }, extra);
}

export function applyWeakness(target: string, amount: number, extra?: { as?: string; type?: string }): Step {
  const params: Record<string, unknown> = { target, amount };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  return withAs({ kind: "applyWeakness", params }, extra);
}

export function applyResistance(target: string, amount: number, extra?: { as?: string; type?: string }): Step {
  const params: Record<string, unknown> = { target, amount };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  return withAs({ kind: "applyResistance", params }, extra);
}

export function applyShieldBlock(target: string, amount: number, extra?: { as?: string; type?: string }): Step {
  const params: Record<string, unknown> = { target, amount };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  return withAs({ kind: "applyShieldBlock", params }, extra);
}

export function applyDamage(
  target: string,
  amount: number | string,
  extra?: {
    as?: string;
    type?: string;
    nonlethal?: boolean;
    crit?: boolean;
    traits?: string[];
    raw?: number;
    routed?: boolean;
  },
): Step {
  const params: Record<string, unknown> = { target, amount };
  if (extra?.type !== undefined) {
    params["type"] = extra.type;
  }
  if (extra?.nonlethal === true) {
    params["nonlethal"] = true;
  }
  if (extra?.crit === true) {
    params["crit"] = true;
  }
  if (extra?.traits !== undefined) {
    params["traits"] = extra.traits;
  }
  if (extra?.raw !== undefined) {
    params["raw"] = extra.raw;
  }
  if (extra?.routed === true) {
    params["routed"] = true;
  }
  return withAs({ kind: "applyDamage", params }, extra);
}

export function addEffect(
  target: string,
  effect: string | Record<string, unknown>,
  extra?: { as?: string; value?: number },
): Step {
  const params: Record<string, unknown> = { target, effect };
  if (extra?.value !== undefined) {
    params["value"] = extra.value;
  }
  return withAs({ kind: "addEffect", params }, extra);
}

export function removeEffect(target: string, extra: { slug?: string; effectId?: string; as?: string }): Step {
  const params: Record<string, unknown> = { target };
  if (extra.slug !== undefined) {
    params["slug"] = extra.slug;
  }
  if (extra.effectId !== undefined) {
    params["effectId"] = extra.effectId;
  }
  return withAs({ kind: "removeEffect", params }, extra);
}

export function heal(target: string, amount: number, extra?: { as?: string }): Step {
  return withAs({ kind: "heal", params: { target, amount } }, extra);
}

export function adjustActivity(
  activity: "$activity" | "$parent" | string,
  field: string,
  op: "set" | "add" | "sub" | "min",
  value: unknown,
  extra?: { as?: string },
): Step {
  return withAs({ kind: "adjustActivity", params: { activity, field, op, value } }, extra);
}

export function startActivity(
  kind: string,
  extra?: { as?: string; actor?: string; targets?: string[]; parent?: string; params?: Record<string, unknown> },
): Step {
  const params: Record<string, unknown> = { kind };
  if (extra?.actor !== undefined) {
    params["actor"] = extra.actor;
  }
  if (extra?.targets !== undefined) {
    params["targets"] = extra.targets;
  }
  if (extra?.parent !== undefined) {
    params["parent"] = extra.parent;
  }
  if (extra?.params !== undefined) {
    params["params"] = extra.params;
  }
  return withAs({ kind: "startActivity", params }, extra);
}

export function needsDecision(params: Record<string, unknown>, extra?: { as?: string }): Step {
  return withAs({ kind: "needsDecision", params }, extra);
}

export function die(target: string, extra?: { as?: string }): Step {
  return withAs({ kind: "die", params: { target } }, extra);
}

export function knockOut(target: string, extra?: { as?: string }): Step {
  return withAs({ kind: "knockOut", params: { target } }, extra);
}

export function startDying(target: string, extra?: { as?: string; crit?: boolean }): Step {
  const params: Record<string, unknown> = { target };
  if (extra?.crit === true) {
    params["crit"] = true;
  }
  return withAs({ kind: "startDying", params }, extra);
}

export function setAttribute(
  target: string,
  slug: string,
  value: number | boolean,
  extra?: { as?: string },
): Step {
  return withAs({ kind: "setAttribute", params: { target, slug, value } }, extra);
}

export function adjustAttribute(target: string, slug: string, by: number, extra?: { as?: string }): Step {
  return withAs({ kind: "adjustAttribute", params: { target, slug, by } }, extra);
}

export function leaveInitiative(target: string, extra?: { as?: string }): Step {
  return withAs({ kind: "leaveInitiative", params: { target } }, extra);
}

export function turnStart(who: string, extra?: { as?: string }): Step {
  return withAs({ kind: "turnStart", params: { who } }, extra);
}

export function turnEnd(who: string, extra?: { as?: string }): Step {
  return withAs({ kind: "turnEnd", params: { who } }, extra);
}

export function expireEffects(who: string, at: "turnStart" | "turnEnd", extra?: { as?: string }): Step {
  return withAs({ kind: "expireEffects", params: { who, at } }, extra);
}

export function resetActions(who: string, extra?: { as?: string }): Step {
  return withAs({ kind: "resetActions", params: { who } }, extra);
}

export function countAttack(who: string, extra?: { as?: string }): Step {
  return withAs({ kind: "countAttack", params: { who } }, extra);
}

export function spendAmmo(who: string, ammo: string, extra?: { as?: string }): Step {
  return withAs({ kind: "spendAmmo", params: { who, ammo } }, extra);
}

export function adjustEffect(target: string, extra: { slug?: string; effectId?: string; by: number; as?: string }): Step {
  const params: Record<string, unknown> = { target, by: extra.by };
  if (extra.slug !== undefined) {
    params["slug"] = extra.slug;
  }
  if (extra.effectId !== undefined) {
    params["effectId"] = extra.effectId;
  }
  return withAs({ kind: "adjustEffect", params }, extra);
}

export function reaction(params: Record<string, unknown>, extra?: { as?: string }): Step {
  return withAs({ kind: "reaction", params }, extra);
}

export function move(
  who: string,
  params: { mode: "step" | "stride" | "crawl"; traits: string[]; to?: { x: number; y: number } },
  extra?: { as?: string },
): Step {
  return withAs({ kind: "move", params: { who, ...params } }, extra);
}

export function rollTable(generatorId: string, extra?: { as?: string }): Step {
  return withAs({ kind: "rollTable", params: { generatorId } }, extra);
}

export function generate(
  params: {
    generatorId: string;
    entryIndex: number;
    depth: number;
    hostKind: "map" | "entity";
    hostId: string;
    attach?: "loose" | "child" | "unparented" | { ancestor: string };
  },
  extra?: { as?: string },
): Step {
  return withAs({ kind: "generate", params }, extra);
}

export function setEncounter(
  params: { mapId: string; order: string[]; round?: number } | { clear: true },
  extra?: { as?: string },
): Step {
  return withAs({ kind: "setEncounter", params }, extra);
}

const BUILDERS: Record<StepKind, (...args: never[]) => Step> = {
  spendActions,
  attackRoll,
  savingThrow,
  rollInitiative,
  rollDamage,
  applyImmunity,
  applyWeakness,
  applyResistance,
  applyShieldBlock,
  applyDamage,
  heal,
  addEffect,
  removeEffect,
  adjustEffect,
  adjustActivity,
  startActivity,
  setAttribute,
  adjustAttribute,
  startDying,
  knockOut,
  die,
  leaveInitiative,
  turnStart,
  turnEnd,
  expireEffects,
  resetActions,
  countAttack,
  spendAmmo,
  reaction,
  needsDecision,
  move,
  setEncounter,
  rollTable,
  generate,
};
void BUILDERS;

/**
 * Shared save: `from` is the savingThrow index; `from+1` applies `table` by degree.
 * Returns `next: from+2` after the follow-up, or `done` when the table is empty.
 */
export function basicSave(
  a: ActivityView,
  step: number,
  from: number,
  opts: { who?: string; stat: string; dc: number | string; table: Partial<Record<Degree, Step[]>> },
): RunResult | undefined {
  const who = opts.who ?? a.target;
  if (who === undefined) {
    return { done: true };
  }
  if (step === from) {
    return { do: [savingThrow(who, { stat: opts.stat, dc: opts.dc })], next: from + 1 };
  }
  if (step === from + 1) {
    const save = a.savingThrow;
    const degree = save?.degree as Degree | undefined;
    const follow = degree ? (opts.table[degree] ?? []) : [];
    if (follow.length > 0) {
      return { do: follow, next: from + 2 };
    }
    return { done: true };
  }
  if (step === from + 2) {
    return { done: true };
  }
  return undefined;
}

/** Extra weapon damage die (Remaster Power Attack): `1d8+4` → `2d8+4`. */
export function extraWeaponDie(formula: string): string {
  const match = formula.match(/^(\d*)d(\d+)(.*)$/i);
  if (!match) {
    return formula;
  }
  const n = match[1] === "" || match[1] === undefined ? 1 : Number(match[1]);
  return `${n + 1}d${match[2]}${match[3] ?? ""}`;
}
