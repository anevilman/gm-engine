import { runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/** Stub until the approvals inbox (M16). Logs a GM-facing note and changes no entity. */
export default defineCommand({
  kind: "assistantNote",
  run: (ctx) =>
    runPatches(ctx, () => ({
      perceiverMapIds: [],
      type: "assistantNote",
      payload: ctx.command,
    })),
});
