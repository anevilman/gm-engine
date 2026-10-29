import { isDescendant, reject, runPatches, WORLD_MAP_ID } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "moveMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (command.mapId === WORLD_MAP_ID) {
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
      writer.set(["maps", command.mapId, "parentId"], command.newParent);
      return { perceiverMapIds: [command.mapId, command.newParent], type: "moveMap", payload: command };
    }),
});
