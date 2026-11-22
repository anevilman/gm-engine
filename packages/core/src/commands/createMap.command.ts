import { emptyNotes, validateMapNode } from "../state.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { mapId } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "createMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (!ctx.state.maps[command.parentId]) {
        return reject("unknownRef", `unknown parent map ${command.parentId}`);
      }
      const id = mapId(`map_${ctx.env.cmdId}`);
      if (ctx.state.maps[id]) {
        return reject("invariant", `map ${id} already exists`);
      }
      const node = {
        id,
        parentId: mapId(command.parentId),
        name: command.name,
        kind: command.mapKind,
        notes: emptyNotes(),
        ...(command.grid ? { grid: command.grid } : {}),
        ...(command.background ? { background: command.background } : {}),
      };
      const checked = validateMapNode(node);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      writer.set(["maps", id], checked.map);
      return { perceiverMapIds: unique([command.parentId]), type: "createMap", payload: command };
    }),
});
