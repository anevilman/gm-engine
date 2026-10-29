import { resolveMapId } from "../location.ts";
import { reject, runPatches, splitPath, unique } from "../runtime.ts";
import { validateEntity } from "../state.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "setField",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = ctx.state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      const parts = splitPath(command.path);
      if (!parts) {
        return reject("schema", `invalid field path ${command.path}`);
      }
      writer.set(["entities", command.id, ...parts], command.value);
      const updated = writer.working.entities[command.id];
      const checked = validateEntity(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      return {
        perceiverMapIds: unique([resolveMapId(writer.working, command.id)]),
        actorEntityId: command.id,
        type: "setField",
        payload: command,
      };
    }),
});
