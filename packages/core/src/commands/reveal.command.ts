import { resolveMapId } from "../location.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "reveal",
  slash: {
    usage: "/reveal <id>",
    parse: (tokens, state) => {
      const token = tokens[0];
      if (!token || tokens.length !== 1) {
        return { ok: false, detail: "usage: /reveal <id>" };
      }
      const found = resolveBearer(state, token);
      if (!found.ok) {
        return found;
      }
      return { ok: true, command: { kind: "reveal", id: found.id } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (ctx.state.maps[command.id]) {
        writer.set(["maps", command.id, "visibility"], "all");
        return { perceiverMapIds: [command.id], type: "reveal", payload: command };
      }
      if (ctx.state.entities[command.id]) {
        writer.set(["entities", command.id, "visibility"], "all");
        const map = resolveMapId(ctx.state, command.id);
        return { perceiverMapIds: unique([map ?? ctx.state.worldMapId]), type: "reveal", payload: command };
      }
      return reject("unknownRef", `unknown map or entity ${command.id}`);
    }),
});
