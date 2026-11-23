import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** PC at 0 HP starts dying; dying at the doomed-adjusted threshold kills. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "applyDamage",
    when: { self: "target" },
    reach: "map",
    push: [{ kind: "startDying", params: { target: "$target", line: "{name} is dying {value}" } }],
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
  {
    kind: "timing",
    at: "turnStart",
    reach: "map",
    when: { attr: { slug: "dying", gt: 0 } },
    push: [
      {
        kind: "startActivity",
        params: {
          kind: "recovery-check",
          actor: "$self",
          params: {
            dying: { attr: "dying" },
            dc: { attr: "dying", add: 10 },
          },
        },
      },
    ],
  },
  {
    kind: "after",
    on: "heal",
    reach: "map",
    when: { self: "target", attr: { slug: "dying", present: true }, field: { path: "fields.hp.current", gt: 0 } },
    push: [
      { kind: "adjustAttribute", params: { target: "$target", slug: "dying", by: { attr: "dying", neg: true } } },
      { kind: "setAttribute", params: { target: "$target", slug: "unconscious", value: false } },
      { kind: "adjustAttribute", params: { target: "$target", slug: "wounded", by: 1 } },
    ],
  },
];

const dying: CoreRule = { slug: "dying", hooks };
export default dying;
