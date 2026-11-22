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
  {
    kind: "before",
    on: "startActivity",
    reach: "map",
    when: {
      attr: { slug: "prone", present: true },
      activityTraits: ["move"],
      notActivityKinds: ["stand", "crawl"],
    },
    op: { op: "forbid", reason: "prone" },
  },
];

const prone: CoreRule = { slug: "prone", hooks };
export default prone;
