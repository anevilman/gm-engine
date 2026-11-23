import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Nonlethal 0 HP knocks out; modifiers include the off-guard implication. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    when: { self: "target" },
    reach: "map",
    push: [{ kind: "knockOut", params: { target: "$target", line: "{name} is unconscious" } }],
  },
  {
    kind: "after",
    on: "heal",
    reach: "map",
    when: { self: "target", attr: { slug: "unconscious", present: true }, field: { path: "fields.hp.current", gt: 0 } },
    push: [{ kind: "setAttribute", params: { target: "$target", slug: "unconscious", value: false } }],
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
  {
    kind: "tag",
    tag: "no-perception",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
  },
  {
    kind: "tag",
    tag: "cannot-act",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
  },
  {
    kind: "tag",
    tag: "out-of-encounter",
    reach: "map",
    when: { attr: { slug: "unconscious", present: true } },
  },
];

const unconscious: CoreRule = { slug: "unconscious", hooks };
export default unconscious;
