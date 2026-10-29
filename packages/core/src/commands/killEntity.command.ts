import { hasEffect, resolveMapId } from "../location.ts";
import { instantiateCondition } from "../rules/conditions.ts";
import { removeFromInitiative } from "../rules/consequences.ts";
import { creatureOf, reject, runPatches, unique } from "../runtime.ts";
import type { EffectInstance } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "killEntity",
  run: (ctx) =>
    runPatches(
      ctx,
      (writer) => {
        const command = ctx.command;
        const entity = creatureOf(ctx.state, command.id);
        if (!ctx.state.entities[command.id]) {
          return reject("unknownRef", `unknown entity ${command.id}`);
        }
        if (!entity) {
          return reject("invariant", `cannot kill ${ctx.state.entities[command.id]?.kind} ${command.id}`);
        }
        if (!hasEffect(entity, "dead")) {
          const next: EffectInstance[] = [...entity.fields.effects, instantiateCondition(`eff_${ctx.env.cmdId}`, "dead")];
          writer.engineSet(command.id, "fields.effects", next, "effects pinned, dead not added");
        }
        return {
          perceiverMapIds: unique([resolveMapId(writer.working, command.id)]),
          actorEntityId: command.id,
          type: "killEntity",
          payload: command,
        };
      },
      (session) => {
        const killed = creatureOf(session.working, ctx.command.id);
        if (killed && hasEffect(killed, "dead")) {
          removeFromInitiative(session, ctx.command.id);
        }
      },
    ),
});
