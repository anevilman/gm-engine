import type { Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";

/** Living participants all on one side (or one left) ends the encounter. */
const hooks: Hook[] = [
  {
    kind: "after",
    on: "leaveInitiative",
    reach: "map",
    when: { attr: { slug: "dead", present: true }, encounterSides: { lte: 1 } },
    push: [{ kind: "setEncounter", params: { clear: true } }],
  },
  {
    kind: "after",
    on: "knockOut",
    reach: "map",
    when: {
      self: "target",
      attr: { slug: "unconscious", present: true },
      field: { path: "fields.attributes.dying", present: false },
      encounterSides: { lte: 1 },
    },
    push: [{ kind: "setEncounter", params: { clear: true } }],
  },
];

const encounterEnd: CoreRule = { slug: "encounter-end", hooks };
export default encounterEnd;
