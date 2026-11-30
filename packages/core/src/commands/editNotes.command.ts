import { resolveMapId } from "../location.ts";
import { notesLint } from "../notes-lint.ts";
import { reject, runPatches, unique } from "../runtime.ts";
import { isCreatureKind } from "../state.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "editNotes",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = ctx.state.entities[command.id];
      const map = ctx.state.maps[command.id];
      if (!entity && !map) {
        return reject("unknownRef", `unknown id ${command.id}`);
      }
      if (command.which === "persona") {
        if (!entity || !isCreatureKind(entity.kind)) {
          return reject("invariant", "persona notes belong on a pc, npc, or creature");
        }
        writer.set(["entities", command.id, "persona"], command.text);
      } else if (entity) {
        writer.set(["entities", command.id, "notes", command.which], command.text);
      } else {
        writer.set(["maps", command.id, "notes", command.which], command.text);
      }
      writer.warnings.push(...notesLint(command.text));
      const mapIdFor = entity ? resolveMapId(writer.working, command.id) : command.id;
      return {
        perceiverMapIds: unique([mapIdFor]),
        actorEntityId: entity ? command.id : undefined,
        type: "editNotes",
        payload: command,
      };
    }),
});
