import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

const hooks: Hook[] = [
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "off-guard", present: true } },
    mod: { slug: "off-guard", type: "circumstance", selector: "ac", value: -2 },
  },
];

const offGuard: CoreRule = { slug: "off-guard", hooks };
export default offGuard;
