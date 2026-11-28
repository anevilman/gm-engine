import { resolveMapId } from "../location.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "say",
  run: (ctx) =>
    runPatches(ctx, () => {
      const command = ctx.command;
      if (command.speaker !== "gm" && !ctx.state.entities[command.speaker]) {
        return reject("unknownRef", `unknown speaker ${command.speaker}`);
      }
      const map = command.speaker === "gm" ? ctx.state.worldMapId : resolveMapId(ctx.state, command.speaker) ?? ctx.state.worldMapId;
      const actor = command.speaker === "gm" ? undefined : command.speaker;
      return { perceiverMapIds: unique([map]), actorEntityId: actor, type: "say", payload: command };
    }),
});
