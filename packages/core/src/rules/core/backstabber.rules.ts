import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Player Core: Backstabber deals +1 precision vs off-guard; a crit doubles that extra. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    reach: "map",
    when: {
      self: "target",
      field: { path: "fields.attributes.off-guard", present: true },
      trait: "backstabber",
      param: { name: "crit", eq: true },
    },
    push: [{ kind: "applyDamage", params: { target: "$target", amount: 2, type: "precision", crit: true } }],
  },
  {
    kind: "after",
    on: "applyDamage",
    reach: "map",
    when: {
      self: "target",
      field: { path: "fields.attributes.off-guard", present: true },
      trait: "backstabber",
      param: { name: "crit", present: false },
    },
    push: [{ kind: "applyDamage", params: { target: "$target", amount: 1, type: "precision" } }],
  },
];

const backstabber: CoreRule = { slug: "backstabber", hooks };
export default backstabber;
