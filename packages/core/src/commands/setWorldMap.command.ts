import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "setWorldMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const map = ctx.state.maps[command.mapId];
      if (!map) {
        return reject("unknownRef", `unknown map ${command.mapId}`);
      }
      if (map.parentMapId !== null) {
        return reject("invariant", "the campaign root cannot have a parent");
      }
      if (map.kind !== "region") {
        return reject("invariant", "the campaign root must be a region");
      }
      if (map.grid) {
        return reject("invariant", "the campaign root is theater-of-mind");
      }
      writer.set(["worldMapId"], command.mapId);
      return { perceiverMapIds: [command.mapId], type: "setWorldMap", payload: command };
    }),
});
