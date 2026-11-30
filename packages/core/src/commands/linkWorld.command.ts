import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/**
 * Log that the GM started the linking pass. The handler does not call a model.
 * The server runs the pass after this event and applies each decision as its own command.
 * Replay folds this event's patches (none) and does not call the port.
 */
export default defineCommand({
  kind: "linkWorld",
  slash: {
    usage: "/linkWorld",
    parse: (tokens) => {
      if (tokens.length > 0) {
        return { ok: false, detail: "linkWorld takes no arguments" };
      }
      return { ok: true, command: { kind: "linkWorld" } };
    },
  },
  run: (ctx) => {
    if (!ctx.state.maps[ctx.state.worldMapId]) {
      return reject("invariant", "missing world root");
    }
    return runPatches(ctx, () => ({
      perceiverMapIds: [ctx.state.worldMapId],
      type: "linkWorld",
      payload: ctx.command,
    }));
  },
});
