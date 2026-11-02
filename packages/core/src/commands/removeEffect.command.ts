import { applyRemoveEffect } from "../rules/effects.ts";
import { beginActivity, runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runPatches, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "removeEffect",
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.asOverride) {
      const session = runQueueSession(ctx);
      const rootSeq = ctx.state.version + 1;
      const begun = beginActivity(
        session,
        stampRoot(
          {
            actor: command.target,
            rootSeq,
            wrapRoot: {
              type: "removeEffect",
              payload: command,
              perceiverMapIds: targetPerceivers(ctx.state, command.target),
              actorEntityId: command.target,
            },
          },
          ctx.env,
          ctx.authority,
        ),
        {
          kind: "engine-steps",
          actor: command.target,
          targets: [command.target],
          prepared: [{ kind: "removeEffect", params: { target: command.target, effectId: command.effectId } }],
          preparedDone: true,
        },
      );
      if (!begun.ok) {
        return reject(begun.reason, begun.detail);
      }
      const halt = runQueue(session, stampRoot({ actor: command.target, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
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
