import { Session } from "../draft.ts";
import { activityOf, rootActivityId } from "../rules/activity-def.ts";
import { removeActivityTree } from "../rules/runner.ts";
import { finalize, reject, stampRoot } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

function pickActivity(ctx: { state: import("../types.ts").WorldState; command: { activityId?: string; rootSeq?: number } }): string | undefined {
  if (ctx.command.activityId) {
    return ctx.command.activityId;
  }
  if (ctx.command.rootSeq !== undefined) {
    for (const entity of Object.values(ctx.state.entities)) {
      if (entity.kind === "activity" && entity.fields.rootSeq === ctx.command.rootSeq && entity.fields.parent === undefined) {
        return entity.id;
      }
    }
  }
  const paused = ctx.state.pending?.paused?.activityId;
  if (paused) {
    return rootActivityId(ctx.state, paused);
  }
  const front = ctx.state.pending?.queue[0]?.activityId;
  if (front) {
    return rootActivityId(ctx.state, front);
  }
  const any = Object.values(ctx.state.entities).find((entity) => entity.kind === "activity" && entity.fields.parent === undefined && !entity.fields.done);
  return any?.id;
}

export default defineCommand({
  kind: "cancelAction",
  slash: {
    usage: "/cancelAction [activityId]",
    parse: (tokens, state) => {
      if (tokens.length === 0) {
        return { ok: true, command: { kind: "cancelAction" } };
      }
      const tok = tokens[0]!;
      if (state.entities[tok]?.kind === "activity") {
        return { ok: true, command: { kind: "cancelAction", activityId: tok } };
      }
      const who = resolveEntity(state, tok);
      if (who.ok && who.entity.kind === "activity") {
        return { ok: true, command: { kind: "cancelAction", activityId: who.entity.id } };
      }
      return { ok: true, command: { kind: "cancelAction", activityId: tok } };
    },
  },
  run: (ctx) => {
    const activityId = pickActivity(ctx);
    if (!activityId || !activityOf(ctx.state, activityId)) {
      return reject("noPendingAction", "no pending action");
    }
    const activity = activityOf(ctx.state, activityId)!;
    const session = new Session(ctx.env.cmdId, ctx.state, false, ctx.trace, ctx.env.causedBy);
    removeActivityTree(
      session,
      stampRoot(
        { actor: activity.fields.actor, rootSeq: activity.fields.rootSeq, causedBy: activity.fields.rootSeq },
        ctx.env,
        ctx.authority,
      ),
      activityId,
      "cancelAction",
    );
    return finalize(ctx.state, session, ctx.visibility);
  },
});
