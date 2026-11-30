import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/**
 * Log that the GM started the detail pass. The handler does not call a model.
 * The server runs the pass after this event and applies each fill as its own command.
 * Replay folds this event's patches (none) and does not call the port.
 */
export default defineCommand({
  kind: "detailWorld",
  slash: {
    usage: "/detailWorld",
    parse: (tokens) => {
      if (tokens.length > 0) {
        return { ok: false, detail: "detailWorld takes no arguments" };
      }
      return { ok: true, command: { kind: "detailWorld" } };
    },
  },
  run: (ctx) => {
    if (!ctx.state.maps[ctx.state.worldMapId]) {
      return reject("invariant", "missing world root");
    }
    return runPatches(ctx, () => ({
      perceiverMapIds: [ctx.state.worldMapId],
      type: "detailWorld",
      payload: ctx.command,
    }));
  },
});
