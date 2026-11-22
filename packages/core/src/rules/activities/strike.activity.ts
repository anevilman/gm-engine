import type { ActivityQuery, ActivityView, RunResult } from "../activity-def.ts";
import { attackRequirements } from "../strike-legality.ts";
import { defineActivity } from "../activity-def.ts";
import { applyDamage, attackRoll, countAttack, rollDamage, spendActions, spendAmmo } from "../step-builders.ts";
import type { StrikeTemplate } from "../../types.ts";

interface WeaponView {
  formula: string;
  type: string;
  stat: string;
  traits: string[];
}

function asStrike(
  value: unknown,
): { id?: string; damage?: { dice: string; type: string }[]; traits?: string[]; ammo?: string } | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  return value as { id?: string; damage?: { dice: string; type: string }[]; traits?: string[]; ammo?: string };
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

function nonlethalStrike(a: ActivityView, traits: string[]): boolean {
  return a.nonlethal === true || traits.includes("nonlethal");
}

function finish(a: ActivityView, weapon: WeaponView): RunResult {
  const target = a.target ?? a.actor;
  const crit = a.attackRoll?.degree === "critSuccess";
  const weaponTotal = a.rollDamage?.total ?? 0;
  const deadlyTotal = a.deadly?.total ?? 0;
  const nonlethal = nonlethalStrike(a, weapon.traits);
  return {
    do: [applyDamage(target, weaponTotal + deadlyTotal, { type: weapon.type, crit, traits: weapon.traits, nonlethal })],
    done: true,
  };
}

function strikeOf(q: ActivityQuery): StrikeTemplate | undefined {
  const strike = q.params?.["strike"];
  if (!strike || typeof strike !== "object") {
    return undefined;
  }
  return strike as StrikeTemplate;
}

function strikeRequirements(q: ActivityQuery) {
  const base = attackRequirements(q);
  if (base !== true) {
    return base;
  }
  const strike = strikeOf(q);
  if (!strike) {
    return true;
  }
  const innate = strike.traits.includes("nonlethal");
  const flagged = q.params?.["nonlethal"] === true;
  if (innate && !flagged) {
    return "this weapon is nonlethal";
  }
  if (flagged && !innate && strike.kind !== "melee") {
    return "a ranged weapon without the nonlethal trait cannot Strike nonlethally";
  }
  return true;
}

function strikeVariants(q: ActivityQuery): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const strike of q.actor.fields.strikes) {
    if (strike.traits.includes("nonlethal")) {
      out.push({ weapon: strike.id, nonlethal: true });
      continue;
    }
    out.push({ weapon: strike.id });
    if (strike.kind === "melee") {
      out.push({ weapon: strike.id, nonlethal: true });
    }
  }
  return out;
}

export default defineActivity({
  kind: "strike",
  cost: { actions: 1 },
  traits: ["attack"],
  targets: { min: 1, max: 1, kind: "creature" },
  weapons: "strikes",
  variants: strikeVariants,
  requirements: (q) => strikeRequirements(q),
  run(a, step) {
    const weapon = weaponOf(a);
    const nonlethal = nonlethalStrike(a, weapon.traits);
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1: {
        if (!a.target) {
          return { done: true };
        }
        return {
          do: [attackRoll(a.actor, a.target, { stat: weapon.stat, traits: weapon.traits, nonlethal })],
          next: 2,
        };
      }
      case 2: {
        const steps = [countAttack(a.actor)];
        const ammo = asStrike(a.strike)?.ammo;
        if (ammo) {
          steps.push(spendAmmo(a.actor, ammo));
        }
        return { do: steps, next: 3 };
      }
      case 3: {
        if (a.cancelled) {
          return { done: true };
        }
        const degree = a.attackRoll?.degree;
        if (degree === "success" || degree === "critSuccess") {
          return {
            do: [rollDamage(a.target ?? a.actor, weapon.formula, { type: weapon.type, double: degree === "critSuccess" })],
            next: 4,
          };
        }
        return { done: true };
      }
      case 4: {
        const crit = a.attackRoll?.degree === "critSuccess";
        const sides = crit ? deadlySides(weapon.traits) : undefined;
        if (sides) {
          return { do: [rollDamage(a.target ?? a.actor, `1d${sides}`, { type: weapon.type, as: "deadly" })], next: 5 };
        }
        return finish(a, weapon);
      }
      case 5:
        return finish(a, weapon);
      default:
        return { done: true };
    }
  },
});
