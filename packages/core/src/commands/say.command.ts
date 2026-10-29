import { resolveMapId } from "../location.ts";
import { reject, runPatches, unique, WORLD_MAP_ID } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "say",
  run: (ctx) =>
    runPatches(ctx, () => {
      const command = ctx.command;
      if (command.speaker !== "gm" && !ctx.state.entities[command.speaker]) {
        return reject("unknownRef", `unknown speaker ${command.speaker}`);
      }
      const map = command.speaker === "gm" ? WORLD_MAP_ID : resolveMapId(ctx.state, command.speaker) ?? WORLD_MAP_ID;
      const actor = command.speaker === "gm" ? undefined : command.speaker;
      return { perceiverMapIds: unique([map]), actorEntityId: actor, type: "say", payload: command };
    }),
});
