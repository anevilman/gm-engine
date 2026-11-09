import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

const hooks: Hook[] = [
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "prone", present: true } },
    mod: { slug: "prone", type: "circumstance", selector: "attack-roll", value: -2 },
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "prone", present: true } },
    mod: { slug: "off-guard", type: "circumstance", selector: "ac", value: -2 },
  },
];

const prone: CoreRule = { slug: "prone", hooks };
export default prone;
