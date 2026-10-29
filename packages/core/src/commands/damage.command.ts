import { resolveMapId } from "../location.ts";
import { damageSteps } from "../rules/test-content.ts";
import { finishQueue, reject, runQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "damage",
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.state.entities[command.target]) {
      return reject("unknownRef", `unknown entity ${command.target}`);
    }
    const hasFormula = command.formula !== undefined;
    const hasAmount = command.amount !== undefined;
    if (hasFormula === hasAmount) {
      return reject("schema", "damage needs exactly one of formula or amount");
    }
    const session = runQueueSession(ctx);
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.target,
          rootSeq: ctx.state.version + 1,
          queue: damageSteps({
            target: command.target,
            formula: command.formula,
            amount: command.amount,
            type: command.type,
            nonlethal: command.nonlethal,
          }),
          wrapRoot: {
            type: "damage",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.target)]),
            actorEntityId: command.target,
          },
        },
        ctx.env,
        ctx.authority,
      ),
    );
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
