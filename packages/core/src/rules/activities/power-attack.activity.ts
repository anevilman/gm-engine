import { defineActivity } from "../activity-def.ts";
import { attackRequirements } from "../strike-legality.ts";
import { applyDamage, attackRoll, extraWeaponDie, rollDamage, spendActions } from "../step-builders.ts";

function weaponOf(a: { weapon?: unknown; strikes?: unknown; strike?: unknown }): { formula: string; type: string; stat: string } {
  const weapon = a.weapon as { dice?: string; type?: string; formula?: string } | undefined;
  const chosen = a.strike as { id?: string; kind?: string; damage?: { dice: string; type: string }[] } | undefined;
  const strikes = a.strikes as { id?: string; kind?: string; damage?: { dice: string; type: string }[] }[] | undefined;
  const melee = chosen ?? strikes?.find((item) => item.kind === "melee") ?? strikes?.[0];
  const stat = melee?.id ? `attack:${melee.id}` : "attack-roll";
  if (weapon && (weapon.dice || weapon.formula)) {
    return { formula: weapon.formula ?? weapon.dice ?? "1d8", type: weapon.type ?? "slashing", stat };
  }
  const first = melee?.damage?.[0];
  if (first) {
    return { formula: first.dice, type: first.type, stat };
  }
  return { formula: "1d8", type: "slashing", stat };
}

/** Remaster Player Core: Power Attack is two actions, a melee Strike with one extra weapon damage die. */
export default defineActivity({
  kind: "power-attack",
  cost: { actions: 2 },
  traits: ["flourish", "attack"],
  requirements: (q) => {
    if (!q.actor.fields.strikes.some((item) => item.kind === "melee")) {
      return "Power Attack requires a melee weapon";
    }
    return attackRequirements(q);
  },
  run(a, step) {
    const weapon = weaponOf(a as never);
    const formula = extraWeaponDie(weapon.formula);
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 2)], next: 1 };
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
        const degree = (a.attackRoll as { degree?: string } | undefined)?.degree;
        if (degree === "success" || degree === "critSuccess") {
          return {
            do: [rollDamage(a.target ?? a.actor, formula, { type: weapon.type, double: degree === "critSuccess" })],
            next: 3,
          };
        }
        return { done: true };
      }
      case 3: {
        const total = (a.rollDamage as { total?: number } | undefined)?.total ?? 0;
        const crit = (a.attackRoll as { degree?: string } | undefined)?.degree === "critSuccess";
        return { do: [applyDamage(a.target ?? a.actor, total, { type: weapon.type, crit })], done: true };
      }
      default:
        return { done: true };
    }
  },
});
