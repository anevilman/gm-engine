import type { ActivityQuery } from "../activity-def.ts";
import { defineActivity } from "../activity-def.ts";
import { raiseAShieldEffect } from "../core/raise-a-shield.ts";
import { addEffect, spendActions } from "../step-builders.ts";

function attributeOn(q: ActivityQuery, slug: string): boolean {
  const value = q.actor.fields.attributes?.[slug];
  return value === true || (typeof value === "number" && value > 0);
}

/** Player Core: a broken or destroyed shield is unusable, so it cannot be raised. */
function requirement(q: ActivityQuery): true | string {
  const shield = q.actor.fields.shield;
  if (!shield) {
    return "no shield";
  }
  if (shield.hp.current <= 0 || attributeOn(q, "shield-destroyed")) {
    return "shield destroyed";
  }
  if ((typeof shield.bt === "number" && shield.hp.current <= shield.bt) || attributeOn(q, "shield-broken")) {
    return "shield broken";
  }
  return true;
}

export default defineActivity({
  kind: "raise-a-shield",
  cost: { actions: 1 },
  requirements: requirement,
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1: {
        const { id: _id, ...body } = raiseAShieldEffect("raise", a.actor);
        return { do: [addEffect(a.actor, body)], done: true };
      }
      default:
        return { done: true };
    }
  },
});
