import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";

export default defineStep({
  kind: "reaction",
  output: DefaultStepOutput,
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => ({
    ok: true,
    type: "stepResolved",
    payload: { kind: "stepResolved", step: ctx.step },
    output: { ok: true as const },
    perceiverIds: [ctx.actor],
    actorEntityId: ctx.actor,
  }),
});
