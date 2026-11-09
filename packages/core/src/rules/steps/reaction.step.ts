import type { Step } from "../../types.ts";
import { creatureOf } from "../actors.ts";
import { creatureActions } from "../effects.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";

function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export default defineStep({
  kind: "reaction",
  output: DefaultStepOutput,
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => {
    const who = whoOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, who);
    if (!entity || !creatureActions(entity).reaction) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: entity ? "reaction already spent" : `unknown creature ${who}` },
        output: { ok: true as const },
        perceiverIds: [ctx.actor],
        actorEntityId: ctx.actor,
      };
    }
    const actions = creatureActions(entity);
    ctx.writer.engineSet(who, "fields.actions", { left: actions.left, reaction: false }, "actions pinned, reaction not spent");
    return {
      ok: true,
      type: "stepResolved",
      payload: { kind: "stepResolved", step: ctx.step },
      output: { ok: true as const },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});
