import { validateMapNode } from "../state.ts";
import { blockedSegment, canonicalSame, EDITABLE_MAP_KEYS, reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "editMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const map = ctx.state.maps[command.mapId];
      if (!map) {
        return reject("unknownRef", `unknown map ${command.mapId}`);
      }
      for (const patch of command.patch) {
        const head = patch.path[0];
        if (typeof head !== "string" || !EDITABLE_MAP_KEYS.has(head)) {
          return reject("schema", `cannot edit map path ${patch.path.join(".")}`);
        }
        if (blockedSegment(patch.path)) {
          return reject("schema", "blocked patch path");
        }
        const full = ["maps", command.mapId, ...patch.path];
        if (patch.op === "delete") {
          writer.del(full);
        } else {
          writer.set(full, patch.value);
        }
        if (head === "name" && patch.op === "set") {
          writer.set(["maps", command.mapId, "nameFromGm"], true);
        }
        if (head === "description" && patch.op === "set") {
          writer.set(["maps", command.mapId, "descriptionFromGm"], true);
        }
      }
      const updated = writer.working.maps[command.mapId];
      const checked = validateMapNode(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      if (!canonicalSame(checked.map, updated)) {
        writer.set(["maps", command.mapId], checked.map);
      }
      return { perceiverMapIds: [command.mapId], type: "editMap", payload: command };
    }),
});
