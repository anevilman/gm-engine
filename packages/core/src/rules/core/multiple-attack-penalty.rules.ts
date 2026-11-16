import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Player Core: MAP is an untyped penalty on attacks after the first this turn. Agile is −4/−8. */
const hooks: Hook[] = [
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor", field: { path: "fields.attacksThisTurn", eq: 1 }, trait: "agile" },
    mod: { slug: "multiple-attack-penalty", type: "untyped", selector: "attack-roll", value: -4 },
  },
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor", field: { path: "fields.attacksThisTurn", eq: 1 }, withoutTrait: "agile" },
    mod: { slug: "multiple-attack-penalty", type: "untyped", selector: "attack-roll", value: -5 },
  },
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor", field: { path: "fields.attacksThisTurn", gt: 1 }, trait: "agile" },
    mod: { slug: "multiple-attack-penalty", type: "untyped", selector: "attack-roll", value: -8 },
  },
  {
    kind: "modifier",
    on: "attackRoll",
    reach: "map",
    when: { self: "actor", field: { path: "fields.attacksThisTurn", gt: 1 }, withoutTrait: "agile" },
    mod: { slug: "multiple-attack-penalty", type: "untyped", selector: "attack-roll", value: -10 },
  },
];

const multipleAttackPenalty: CoreRule = { slug: "multiple-attack-penalty", hooks };
export default multipleAttackPenalty;
