import { resolveMapId, validateLocation } from "../location.ts";
import { controllerFor, reject, runPatches, unique } from "../runtime.ts";
import { materializeFreeform } from "../state.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "spawnEntity",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (!("freeform" in command.from)) {
        return reject("invariant", "template spawn is milestone M4");
      }
      const id = `ent_${ctx.env.cmdId}`;
      if (ctx.state.entities[id]) {
        return reject("invariant", `entity ${id} already exists`);
      }
      const where = validateLocation(ctx.state, command.at, id);
      if (where) {
        return reject(where.reason, where.detail);
      }
      const built = materializeFreeform(command.from.freeform, id, command.at, controllerFor(ctx.env.actor), command.name);
      if (!built.ok) {
        return reject("schema", built.detail);
      }
      writer.set(["entities", id], built.entity);
      const map = resolveMapId(writer.working, id);
      return { perceiverMapIds: unique([map]), actorEntityId: id, type: "spawnEntity", payload: command };
    }),
});
