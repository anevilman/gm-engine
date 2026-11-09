import { setEncounter } from "../rules/step-builders.ts";
import { runQueue } from "../rules/runner.ts";
import { finishQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { resolveMapId } from "../location.ts";
import { defineCommand } from "./command-def.ts";
import { beginCommandActivity } from "./activity-command.ts";

export default defineCommand({
  kind: "endEncounter",
  slash: {
    usage: "/endEncounter",
    parse: (tokens) => {
      if (tokens.length > 0) {
        return { ok: false, detail: "endEncounter takes no arguments" };
      }
      return { ok: true, command: { kind: "endEncounter" } };
    },
  },
  steps(_a, step) {
    if (step === 0) {
      return { do: [setEncounter({ clear: true })], done: true };
    }
    return { done: true };
  },
  run: (ctx) => {
    const encounter = ctx.state.encounter;
    if (!encounter) {
      return { ok: true, events: [], state: ctx.state, warnings: [] };
    }
    const actor = encounter.order[encounter.turnIndex] ?? encounter.order[0] ?? "world";
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    const begun = beginCommandActivity(
      session,
      stampRoot(
        {
          actor,
          rootSeq,
          wrapRoot: {
            type: "endEncounter",
            payload: { kind: "endEncounter" },
            perceiverMapIds: unique([encounter.mapId, resolveMapId(ctx.state, actor) ?? encounter.mapId]),
            actorEntityId: ctx.state.entities[actor] ? actor : undefined,
          },
        },
        ctx.env,
        ctx.authority,
      ),
      { command: "endEncounter", actor, targets: encounter.order },
    );
    if (!begun.ok) {
      return { ok: false, reason: begun.reason, detail: begun.detail };
    }
    const halt = runQueue(session, stampRoot({ actor, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
