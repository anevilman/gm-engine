import type { ActivityView, RunResult } from "../activity-def.ts";
import { attackRequirements } from "../strike-legality.ts";
import { defineActivity } from "../activity-def.ts";
import { applyDamage, attackRoll, rollDamage, spendActions } from "../step-builders.ts";

interface WeaponView {
  formula: string;
  type: string;
  stat: string;
  traits: string[];
}

function asStrike(value: unknown): { id?: string; damage?: { dice: string; type: string }[]; traits?: string[] } | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  return value as { id?: string; damage?: { dice: string; type: string }[]; traits?: string[] };
}

function weaponOf(a: ActivityView): WeaponView {
  const weapon = a.weapon as { dice?: string; type?: string; formula?: string } | undefined;
  if (weapon && (weapon.dice || weapon.formula)) {
    return { formula: weapon.formula ?? weapon.dice ?? "1d4", type: weapon.type ?? "slashing", stat: "attack-roll", traits: [] };
  }
  const strike = asStrike(a.strike) ?? asStrike(Array.isArray(a.strikes) ? a.strikes[0] : undefined);
  const die = strike?.damage?.[0];
  return {
    formula: die?.dice ?? "1d4",
    type: die?.type ?? "slashing",
    stat: strike?.id ? `attack:${strike.id}` : "attack-roll",
    traits: strike?.traits ?? [],
  };
}

function deadlySides(traits: string[]): number | undefined {
  for (const trait of traits) {
    const match = /^deadly-d(\d+)$/.exec(trait);
    if (match?.[1]) {
      return Number(match[1]);
    }
  }
  return undefined;
}

function finish(a: ActivityView, weapon: WeaponView): RunResult {
  const target = a.target ?? a.actor;
  const crit = a.attackRoll?.degree === "critSuccess";
  const weaponTotal = a.rollDamage?.total ?? 0;
  const deadlyTotal = a.deadly?.total ?? 0;
  const steps = [applyDamage(target, weaponTotal + deadlyTotal, { type: weapon.type, crit })];
  if (weapon.traits.includes("backstabber") && a.offGuard === true) {
    steps.push(applyDamage(target, crit ? 2 : 1, { type: "precision", crit }));
  }
  return { do: steps, done: true };
}

export default defineActivity({
  kind: "strike",
  cost: { actions: 1 },
  traits: ["attack"],
  requirements: (q) => attackRequirements(q),
  run(a, step) {
    const weapon = weaponOf(a);
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1: {
        if (!a.target) {
          return { done: true };
        }
        return { do: [attackRoll(a.actor, a.target, { stat: weapon.stat })], next: 2 };
      }
      case 2: {
        if (a.cancelled) {
          return { done: true };
        }
        const degree = a.attackRoll?.degree;
        if (degree === "success" || degree === "critSuccess") {
          return {
            do: [rollDamage(a.target ?? a.actor, weapon.formula, { type: weapon.type, double: degree === "critSuccess" })],
            next: 3,
          };
        }
        return { done: true };
      }
      case 3: {
        const crit = a.attackRoll?.degree === "critSuccess";
        const sides = crit ? deadlySides(weapon.traits) : undefined;
        if (sides) {
          return { do: [rollDamage(a.target ?? a.actor, `1d${sides}`, { type: weapon.type, as: "deadly" })], next: 4 };
        }
        return finish(a, weapon);
      }
      case 4:
        return finish(a, weapon);
      default:
        return { done: true };
    }
  },
});
