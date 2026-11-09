import { DefaultStepOutput, defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

export default defineStep({
  kind: "setEncounter",
  output: DefaultStepOutput,
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => {
    if (ctx.step.params["clear"] === true) {
      if (!ctx.writer.working.encounter) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", why: "no encounter" },
          output: { ok: true as const },
          perceiverIds: [ctx.actor],
          actorEntityId: ctx.actor,
        };
      }
      ctx.writer.set(["encounter"], null);
      return {
        ok: true,
        type: "encounterEnded",
        payload: { kind: "encounterEnded" },
        output: { ok: true as const },
        perceiverIds: [ctx.actor],
        actorEntityId: ctx.actor,
      };
    }
    const mapId = ctx.step.params["mapId"];
    const order = ctx.step.params["order"];
    if (typeof mapId !== "string" || !ctx.writer.working.maps[mapId]) {
      return rejectHalt("unknownRef", `unknown map ${String(mapId)}`);
    }
    if (!Array.isArray(order) || order.length === 0 || order.some((id) => typeof id !== "string")) {
      return rejectHalt("schema", "encounter order must list participants");
    }
    const ids = order.map(String);
    for (const id of ids) {
      if (!ctx.writer.working.entities[id]) {
        return rejectHalt("unknownRef", `unknown entity ${id}`);
      }
    }
    const round = typeof ctx.step.params["round"] === "number" ? ctx.step.params["round"] : 1;
    const reactionAvailable: Record<string, boolean> = {};
    for (const id of ids) {
      reactionAvailable[id] = true;
    }
    ctx.writer.set(["encounter"], {
      mapId,
      round,
      order: ids,
      turnIndex: 0,
      turn: { actionsLeft: 3, reactionAvailable, attacksThisTurn: 0 },
    });
    return {
      ok: true,
      type: "encounterStarted",
      payload: { kind: "encounterStarted", mapId, order: ids, round },
      output: { ok: true as const },
      perceiverIds: ids,
      actorEntityId: ctx.actor,
    };
  },
});
