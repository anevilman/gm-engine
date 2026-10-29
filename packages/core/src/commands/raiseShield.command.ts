import { resolveMapId } from "../location.ts";
import { cloneSteps, raiseShieldSteps } from "../rules/test-content.ts";
import { creatureOf, finishQueue, reject, runQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "raiseShield",
  run: (ctx) => {
    const command = ctx.command;
    const actor = creatureOf(ctx.state, command.actor);
    if (!ctx.state.entities[command.actor]) {
      return reject("unknownRef", `unknown entity ${command.actor}`);
    }
    if (!actor?.fields.shield) {
      return reject("invariant", `entity ${command.actor} has no shield`);
    }
    const session = runQueueSession(ctx);
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.actor,
          rootSeq: ctx.state.version + 1,
          queue: cloneSteps(raiseShieldSteps()),
          wrapRoot: {
            type: "raiseShield",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.actor)]),
            actorEntityId: command.actor,
          },
        },
        ctx.env,
        ctx.authority,
      ),
    );
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
