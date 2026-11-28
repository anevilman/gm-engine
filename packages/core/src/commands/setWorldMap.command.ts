import { campaignRootProblem } from "../map-tree.ts";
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
      const problem = campaignRootProblem(map);
      if (problem) {
        return reject("invariant", problem);
      }
      writer.set(["worldMapId"], command.mapId);
      return { perceiverMapIds: [command.mapId], type: "setWorldMap", payload: command };
    }),
});
