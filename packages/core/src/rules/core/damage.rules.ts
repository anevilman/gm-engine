import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/**
 * World `before` hook on `applyDamage`. A creature HP instance (target
 * present, no shield `path`, not already `routed`) becomes `resolve-damage`.
 * `{ param }` copies amount, type, raw, nonlethal, crit, and traits.
 * `applyDamage`'s precondition has already required the target to be a creature.
 */
const hooks: Hook[] = [
  {
    kind: "before",
    on: "applyDamage",
    reach: "map",
    when: {
      params: [
        { name: "target", present: true },
        { name: "path", present: false },
        { name: "routed", ne: true },
      ],
    },
    op: {
      op: "replaceStep",
      step: {
        kind: "startActivity",
        params: {
          kind: "resolve-damage",
          targets: ["$target"],
          params: {
            amount: { param: "amount" },
            damageType: { param: "type" },
            type: { param: "type" },
            raw: { param: "raw" },
            nonlethal: { param: "nonlethal" },
            crit: { param: "crit" },
            traits: { param: "traits" },
          },
        },
      },
    },
  },
];

const damage: CoreRule = { slug: "damage", hooks };
export default damage;
