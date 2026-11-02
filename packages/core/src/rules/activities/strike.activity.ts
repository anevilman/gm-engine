import { defineActivity } from "../activity-def.ts";
import { applyDamage, attackRoll, rollDamage, spendActions } from "../step-builders.ts";

function weaponOf(a: { actor: string; strikes?: unknown; weapon?: unknown }): { formula: string; type: string; stat: string } {
  const weapon = a.weapon as { dice?: string; type?: string; formula?: string } | undefined;
  const strikes = a.strikes as { id?: string; damage?: { dice: string; type: string }[] }[] | undefined;
  const first = strikes?.[0];
  const stat = first?.id ? `attack:${first.id}` : "attack-roll";
  if (weapon && (weapon.dice || weapon.formula)) {
    return { formula: weapon.formula ?? weapon.dice ?? "1d4", type: weapon.type ?? "slashing", stat };
  }
  const die = first?.damage?.[0];
  if (die) {
    return { formula: die.dice, type: die.type, stat };
  }
  return { formula: "1d4", type: "slashing", stat };
}

export default defineActivity({
  kind: "strike",
  cost: { actions: 1 },
  run(a, step) {
    const weapon = weaponOf(a as never);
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
        const degree = (a.attackRoll as { degree?: string } | undefined)?.degree;
        if (degree === "success" || degree === "critSuccess") {
          return {
            do: [rollDamage(a.target ?? a.actor, weapon.formula, { type: weapon.type, double: degree === "critSuccess" })],
            next: 3,
          };
        }
        return { done: true };
      }
      case 3: {
        const total = (a.rollDamage as { total?: number } | undefined)?.total ?? 0;
        const type = weaponOf(a as never).type;
        const crit = (a.attackRoll as { degree?: string } | undefined)?.degree === "critSuccess";
        return { do: [applyDamage(a.target ?? a.actor, total, { type, crit })], done: true };
      }
      default:
        return { done: true };
    }
  },
});
