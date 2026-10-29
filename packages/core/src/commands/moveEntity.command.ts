import { resolveMapId, validateLocation } from "../location.ts";
import { reject, runPatches, unique, wouldCycle } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "moveEntity",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = ctx.state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      const where = validateLocation(ctx.state, command.to, command.id);
      if (where) {
        return reject(where.reason, where.detail);
      }
      const origin = resolveMapId(ctx.state, command.id);
      writer.set(["entities", command.id, "location"], command.to);
      if (writer.working.entities[command.id] && wouldCycle(writer.working, command.id)) {
        return reject("invariant", `moving ${command.id} would create a carry cycle`);
      }
      const dest = resolveMapId(writer.working, command.id);
      return {
        perceiverMapIds: unique([origin, dest]),
        actorEntityId: command.id,
        type: "moveEntity",
        payload: command,
      };
    }),
});
