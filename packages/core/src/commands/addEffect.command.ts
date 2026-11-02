import { applyAddEffect } from "../rules/effects.ts";
import { beginActivity, runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runPatches, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "addEffect",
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
              type: "addEffect",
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
          prepared: [{ kind: "addEffect", params: { target: command.target, effect: command.effect } }],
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
