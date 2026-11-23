import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Non-PC lethal damage at 0 HP dies; dead leaves initiative. */
function tag(name: string): Hook {
  return { kind: "tag", tag: name, reach: "map", when: { attr: { slug: "dead", present: true } } };
}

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
  tag("no-perception"),
  tag("cannot-act"),
  tag("no-occupancy"),
  tag("out-of-turn-order"),
  tag("out-of-encounter"),
];

const dead: CoreRule = { slug: "dead", hooks };
export default dead;
