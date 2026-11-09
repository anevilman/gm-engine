import { resolveMapId } from "../location.ts";
import { reject, runPatches, splitPath, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

export default defineCommand({
  kind: "pin",
  slash: {
    usage: "/pin <entity> <path>",
    parse: (tokens, state) => {
      const entityTok = tokens[0];
      const path = tokens[1];
      if (!entityTok || !path) {
        return { ok: false, detail: "missing entity or path" };
      }
      const who = resolveEntity(state, entityTok);
      if (!who.ok) {
        return who;
      }
      return { ok: true, command: { kind: "pin", id: who.entity.id, path } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = ctx.state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      if (!splitPath(command.path)) {
        return reject("schema", `invalid pin path ${command.path}`);
      }
      const next = entity.pins.includes(command.path) ? entity.pins : [...entity.pins, command.path];
      if (next.join("\0") !== entity.pins.join("\0")) {
        writer.set(["entities", command.id, "pins"], next);
      }
      return {
        perceiverMapIds: unique([resolveMapId(ctx.state, command.id)]),
        actorEntityId: command.id,
        type: command.kind,
        payload: { kind: "pinChanged", id: command.id, path: command.path, pinned: true },
      };
    }),
});
