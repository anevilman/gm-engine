import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** PC at 0 HP starts dying; dying at the doomed-adjusted threshold kills. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    when: { self: "target" },
    reach: "map",
    push: [{ kind: "startDying", params: { target: "$target" } }],
  },
  {
    kind: "after",
    on: "setAttribute",
    when: { attr: { slug: "dying", present: true } },
    reach: "map",
    push: [{ kind: "die", params: { target: "$self" } }],
  },
  {
    kind: "after",
    on: "adjustAttribute",
    when: { attr: { slug: "dying", present: true } },
    reach: "map",
    push: [{ kind: "die", params: { target: "$self" } }],
  },
];

const dying: CoreRule = { slug: "dying", hooks };
export default dying;
