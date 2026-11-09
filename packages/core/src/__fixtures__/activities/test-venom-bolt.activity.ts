import { defineActivity } from "../../rules/activity-def.ts";
import { addEffect, applyDamage, attackRoll, basicSave, rollDamage, spendActions } from "../../rules/step-builders.ts";
import { TEST_NAUSEATED } from "../test-content.ts";

export default defineActivity({
  kind: "test-venom-bolt",
  cost: { actions: 2 },
  run(a, step) {
    const target = a.target;
    if (!target) {
      return { done: true };
    }
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 2)], next: 1 };
      case 1:
        return { do: [attackRoll(a.actor, target, { stat: "spell-attack" })], next: 2 };
      case 2: {
        if (a.cancelled) {
          return { done: true };
        }
        const degree = (a.attackRoll as { degree?: string } | undefined)?.degree;
        if (degree === "success" || degree === "critSuccess") {
          return {
            do: [rollDamage(target, "2d6", { type: "poison", double: degree === "critSuccess" })],
            next: 3,
          };
        }
        return { done: true };
      }
      case 3: {
        const total = (a.rollDamage as { total?: number } | undefined)?.total ?? 0;
        const crit = (a.attackRoll as { degree?: string } | undefined)?.degree === "critSuccess";
        return { do: [applyDamage(target, total, { type: "poison", crit })], next: 4 };
      }
      default:
        return basicSave(a, step, 4, {
          who: target,
          stat: "fortitude",
          dc: "$casterSpellDC",
          table: {
            failure: [addEffect(target, TEST_NAUSEATED, { value: 1 })],
            critFailure: [addEffect(target, TEST_NAUSEATED, { value: 2 })],
          },
        }) ?? { done: true };
    }
  },
});
