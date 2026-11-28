import { defineActivity } from "../activity-def.ts";
import { generate, rollTable } from "../step-builders.ts";

/**
 * One top-level activity. Step 0 rolls the root table. Step 1 materializes that
 * entry and rolls every nested table on the same writer. Nested work does not
 * spawn child activities: the host may be a map id.
 */
export default defineActivity({
  kind: "generate",
  cost: { free: true },
  run(a, step) {
    const generatorId = a.generatorId ?? "";
    switch (step) {
      case 0:
        return { do: [rollTable(generatorId)], next: 1 };
      case 1:
        return {
          do: [
            generate({
              generatorId,
              entryIndex: a.rollTable?.entryIndex ?? -1,
              depth: a.depth ?? 0,
              hostKind: a.hostKind ?? "map",
              hostId: a.hostId ?? a.actor,
              ...(a.attach !== undefined ? { attach: a.attach } : {}),
            }),
          ],
          done: true,
        };
      default:
        return { done: true };
    }
  },
});
