import { resolveMapId } from "../location.ts";
import { cloneSteps, spellSteps } from "../rules/test-content.ts";
import { creatureOf, finishQueue, reject, runQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "castSpell",
  run: (ctx) => {
    const command = ctx.command;
    const actor = creatureOf(ctx.state, command.actor);
    if (!ctx.state.entities[command.actor]) {
      return reject("unknownRef", `unknown entity ${command.actor}`);
    }
    if (!actor) {
      return reject("invariant", `entity ${command.actor} cannot cast`);
    }
    const built = spellSteps(command.spell, command.target);
    if ("ok" in built) {
      return reject("schema", built.detail);
    }
    const session = runQueueSession(ctx);
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.actor,
          rootSeq: ctx.state.version + 1,
          queue: cloneSteps(built),
          wrapRoot: {
            type: "castSpell",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.actor), command.target ? resolveMapId(ctx.state, command.target) : undefined]),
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
