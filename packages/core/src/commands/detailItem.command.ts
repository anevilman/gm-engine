import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/**
 * Log that the GM started the detail pass for one map or entity.
 * The handler does not call a model.
 * The server runs that one item after this event and applies `fillDetails` with `causedBy` this seq.
 * Replay folds this event's patches (none) and does not call the port.
 */
export default defineCommand({
  kind: "detailItem",
  slash: {
    usage: "/detailItem <id>",
    parse: (tokens) => {
      const id = tokens[0];
      if (!id || tokens.length !== 1) {
        return { ok: false, detail: "usage: /detailItem <id>" };
      }
      return { ok: true, command: { kind: "detailItem", id } };
    },
  },
  run: (ctx) => {
    const map = ctx.state.maps[ctx.command.id];
    const entity = ctx.state.entities[ctx.command.id];
    if (!map && (!entity || entity.kind === "activity")) {
      return reject("unknownRef", `unknown id ${ctx.command.id}`);
    }
    const perceiver = map
      ? ctx.command.id
      : entity && entity.location.kind === "map"
        ? entity.location.mapId
        : ctx.state.worldMapId;
    return runPatches(ctx, () => ({
      perceiverMapIds: [perceiver],
      type: "detailItem",
      payload: ctx.command,
    }));
  },
});
