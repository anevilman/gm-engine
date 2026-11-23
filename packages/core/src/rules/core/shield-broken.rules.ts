import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/**
 * After a shield takes damage in `applyShieldBlock`, mark it broken at or
 * below its Broken Threshold and destroyed at 0 HP. A missing threshold
 * fails the `ltePath` clause, so only 0 HP destroys that shield.
 * The step sets `blocked` only when a block was taken, so ordinary damage
 * does not stamp these attributes.
 */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyShieldBlock",
    reach: "map",
    when: {
      self: "target",
      param: { name: "blocked", eq: true },
      field: { path: "fields.shield.hp.current", ltePath: "fields.shield.bt" },
    },
    push: [{ kind: "setAttribute", params: { target: "$target", slug: "shield-broken", value: true } }],
  },
  {
    kind: "after",
    on: "applyShieldBlock",
    reach: "map",
    when: {
      self: "target",
      param: { name: "blocked", eq: true },
      field: { path: "fields.shield.hp.current", eq: 0 },
    },
    push: [{ kind: "setAttribute", params: { target: "$target", slug: "shield-destroyed", value: true } }],
  },
];

const shieldBroken: CoreRule = { slug: "shield-condition", hooks };
export default shieldBroken;
