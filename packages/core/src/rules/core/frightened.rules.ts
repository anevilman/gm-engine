import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Frightened N is a status penalty to checks and DCs, and it falls by 1 at end of turn. */
const hooks: Hook[] = [
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "frightened", gt: 0 } },
    mod: { slug: "frightened", type: "status", selector: "all-checks", value: { attr: "frightened", neg: true } },
  },
  {
    kind: "modifier",
    reach: "map",
    when: { attr: { slug: "frightened", gt: 0 } },
    mod: { slug: "frightened", type: "status", selector: "all-dcs", value: { attr: "frightened", neg: true } },
  },
  {
    kind: "timing",
    at: "turnEnd",
    reach: "map",
    when: { attr: { slug: "frightened", gt: 0 } },
    push: [{ kind: "adjustAttribute", params: { target: "$self", slug: "frightened", by: -1 } }],
  },
];

const frightened: CoreRule = { slug: "frightened", hooks };
export default frightened;
