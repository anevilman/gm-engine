import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Nonlethal 0 HP knocks out; modifiers include the off-guard implication. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    when: { self: "target" },
    reach: "map",
    push: [{ kind: "knockOut", params: { target: "$target" } }],
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
    mod: { slug: "unconscious", type: "status", selector: "ac", value: -4 },
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
    mod: { slug: "unconscious", type: "status", selector: "perception", value: -4 },
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
    mod: { slug: "unconscious", type: "status", selector: "reflex", value: -4 },
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
    mod: { slug: "off-guard", type: "circumstance", selector: "ac", value: -2 },
  },
];

const unconscious: CoreRule = { slug: "unconscious", hooks };
export default unconscious;
