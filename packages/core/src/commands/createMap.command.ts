import { nextLinkSeq } from "../map-tree.ts";
import { emptyNotes, validateMapNode } from "../state.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { mapId } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "createMap",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const parent = command.parentMapId;
      if (parent !== undefined && !ctx.state.maps[parent]) {
        return reject("unknownRef", `unknown parent map ${parent}`);
      }
      const id = mapId(`map_${ctx.env.cmdId}`);
      if (ctx.state.maps[id]) {
        return reject("invariant", `map ${id} already exists`);
      }
      const node = {
        id,
        parentMapId: parent === undefined ? null : mapId(parent),
        linkSeq: nextLinkSeq(writer.working),
        name: command.name,
        prompt: command.prompt ?? "",
        description: command.description ?? "",
        generationTags: command.generationTags ?? [],
        visibility: command.generated === true ? ("gm" as const) : (command.visibility ?? "all"),
        kind: command.mapKind,
        notes: emptyNotes(),
        effects: [] as [],
        ...(command.grid ? { grid: command.grid } : {}),
        ...(command.background ? { background: command.background } : {}),
      };
      const checked = validateMapNode(node);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      writer.set(["maps", id], checked.map);
      return { perceiverMapIds: unique([parent ?? id]), type: "createMap", payload: command };
    }),
});
