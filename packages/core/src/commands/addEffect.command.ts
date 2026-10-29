import { applyAddEffect } from "../rules/effects.ts";
import { finishQueue, reject, runPatches, runQueue, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "addEffect",
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.asOverride) {
      const session = runQueueSession(ctx);
      const rootSeq = ctx.state.version + 1;
      const halt = runQueue(
        session,
        stampRoot(
          {
            actor: command.target,
            rootSeq,
            queue: [{ id: "add", kind: "addEffect", depth: 0, params: { target: command.target, effect: command.effect } }],
          },
          ctx.env,
          ctx.authority,
        ),
      );
      return finishQueue(ctx.state, session, halt, ctx.visibility);
    }
    return runPatches(ctx, (writer) => {
      const added = applyAddEffect(writer, command.target, command.effect, `eff_${ctx.env.cmdId}`);
      if (!added.ok) {
        return reject(added.reason ?? "schema", added.detail);
      }
      return {
        perceiverMapIds: targetPerceivers(writer.working, command.target),
        actorEntityId: command.target,
        type: added.type,
        payload: added.payload,
      };
    });
  },
});
