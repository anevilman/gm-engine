import { runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/**
 * Stub until the approvals inbox (M16). Logs the proposal and does not run its items.
 * Accept runs those items later as the GM with `causedBy` this event's seq.
 */
export default defineCommand({
  kind: "propose",
  run: (ctx) =>
    runPatches(ctx, () => ({
      perceiverMapIds: [],
      type: "propose",
      payload: ctx.command,
    })),
});
