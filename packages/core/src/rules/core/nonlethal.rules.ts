import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** A melee Strike made nonlethal takes a circumstance −2 unless the weapon already has the trait. */
const hooks: Hook[] = [
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor", param: { name: "nonlethal", eq: true }, withoutTrait: "nonlethal" },
    mod: { slug: "nonlethal", type: "circumstance", selector: "attack-roll", value: -2 },
  },
];

const nonlethal: CoreRule = { slug: "nonlethal", hooks };
export default nonlethal;
