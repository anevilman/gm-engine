import { nextLinkSeq } from "../map-tree.ts";
import { isDescendant, reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { linkReview } from "./link-review.ts";

export default defineCommand({
  kind: "moveMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (command.mapId === ctx.state.worldMapId) {
        return reject("invariant", "cannot reparent the world root");
      }
      const map = ctx.state.maps[command.mapId];
      if (!map) {
        return reject("unknownRef", `unknown map ${command.mapId}`);
      }
      if (!ctx.state.maps[command.newParent]) {
        return reject("unknownRef", `unknown parent map ${command.newParent}`);
      }
      if (command.newParent === command.mapId || isDescendant(ctx.state, command.mapId, command.newParent)) {
        return reject("mapCycle", `moving ${command.mapId} under ${command.newParent} would cycle`);
      }
      writer.set(["maps", command.mapId, "parentMapId"], command.newParent);
      writer.set(["maps", command.mapId, "linkSeq"], nextLinkSeq(writer.working));
      writer.del(["maps", command.mapId, "unplaced"]);
      if (command.reason) {
        writer.set(
          ["maps", command.mapId, "linkReview"],
          linkReview({
            reason: command.reason,
            model: command.model,
            attempt: command.attempt,
            fallback: command.fallback,
            failures: command.failures,
          }),
        );
      }
      return { perceiverMapIds: [command.mapId, command.newParent], type: "moveMap", payload: command };
    }),
});
