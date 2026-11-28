import { z } from "zod";
import { rollTableEntry } from "../../generators/runner.ts";
import { defineStep, rejectHalt } from "../step-def.ts";

export default defineStep({
  kind: "rollTable",
  output: z.object({ ok: z.literal(true), entryIndex: z.number().int().nonnegative() }).passthrough(),
  preconditions: () => ({ ok: true }),
  run: (ctx) => {
    const generatorId = ctx.step.params["generatorId"];
    if (typeof generatorId !== "string" || generatorId.length === 0) {
      return rejectHalt("schema", "rollTable needs a generator id");
    }
    const rolled = rollTableEntry(ctx.writer, generatorId);
    if (!rolled.ok) {
      return rolled;
    }
    const output = { ok: true as const, entryIndex: rolled.entryIndex };
    return {
      ok: true,
      type: "tableRolled",
      payload: { generatorId, entryIndex: rolled.entryIndex },
      output,
      perceiverIds: [ctx.actor],
      actorEntityId: ctx.actor,
    };
  },
});
