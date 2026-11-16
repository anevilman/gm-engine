import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Player Core / Foundry: untyped −2 per range increment beyond the first. */
const hooks: Hook[] = [
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor" },
    mod: {
      slug: "range-increment",
      type: "untyped",
      selector: "attack-roll",
      value: { derived: "rangeIncrementsBeyond", mul: -2 },
    },
  },
];

const rangeIncrement: CoreRule = { slug: "range-increment", hooks };
export default rangeIncrement;
