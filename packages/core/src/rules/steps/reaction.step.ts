import { defineStep, type StepRunCtx } from "../step-def.ts";

export default defineStep({
  kind: "reaction",
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => ({
    ok: true,
    type: "stepResolved",
    payload: { kind: "stepResolved", step: ctx.step },
    perceiverIds: [ctx.actor],
    actorEntityId: ctx.actor,
  }),
});
