import { applyRemoveEffect } from "../rules/effects.ts";
import { finishQueue, reject, runPatches, runQueue, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "removeEffect",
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
            queue: [{ id: "rm", kind: "removeEffect", depth: 0, params: { target: command.target, effectId: command.effectId } }],
          },
          ctx.env,
          ctx.authority,
        ),
      );
      return finishQueue(ctx.state, session, halt, ctx.visibility);
    }
    return runPatches(ctx, (writer) => {
      const removed = applyRemoveEffect(writer, command.target, { effectId: command.effectId }, "command");
      if (!removed.ok) {
        return reject(removed.reason ?? "unknownRef", removed.detail);
      }
      return {
        perceiverMapIds: targetPerceivers(writer.working, command.target),
        actorEntityId: command.target,
        type: removed.type,
        payload: removed.payload,
      };
    });
  },
});
