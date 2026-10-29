import { resolveMapId } from "../location.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "removeEntity",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = ctx.state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      for (const other of Object.values(ctx.state.entities)) {
        if (other.location.kind === "carried" && other.location.by === command.id) {
          return reject("invariant", `entity ${command.id} is still carrying ${other.id}`);
        }
      }
      const map = resolveMapId(ctx.state, command.id);
      writer.del(["entities", command.id]);
      return { perceiverMapIds: unique([map]), type: "removeEntity", payload: command };
    }),
});
