import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Non-PC lethal damage at 0 HP dies; dead leaves initiative. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    when: { self: "target" },
    reach: "map",
    push: [{ kind: "die", params: { target: "$target" } }],
  },
  {
    kind: "after",
    on: "die",
    reach: "map",
    push: [{ kind: "leaveInitiative", params: { target: "$target" } }],
  },
  {
    kind: "after",
    on: "setAttribute",
    when: { attr: { slug: "dead", eq: true } },
    reach: "map",
    push: [{ kind: "leaveInitiative", params: { target: "$self" } }],
  },
];

const dead: CoreRule = { slug: "dead", hooks };
export default dead;
