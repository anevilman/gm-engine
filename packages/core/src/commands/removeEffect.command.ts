import { applyRemoveEffect } from "../rules/effects.ts";
import { runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runPatches, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import type { WorldState } from "../types.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

function effectsOf(state: WorldState, id: string): { id: string; slug: string }[] {
  const entity = state.entities[id];
  if (entity) {
    if (entity.kind === "activity") {
      return [];
    }
    return entity.fields.effects ?? [];
  }
  return state.maps[id]?.effects ?? [];
}

export default defineCommand({
  kind: "removeEffect",
  slash: {
    usage: "/removeEffect <bearer> <effectId|slug>",
    parse: (tokens, state) => {
      const entityTok = tokens[0];
      const which = tokens[1];
      if (!entityTok || !which) {
        return { ok: false, detail: "missing bearer or effect" };
      }
      const who = resolveBearer(state, entityTok);
      if (!who.ok) {
        return who;
      }
      const effects = effectsOf(state, who.id);
      const byId = effects.find((effect) => effect.id === which);
      const bySlug = effects.find((effect) => effect.slug === which);
      const effectId = byId?.id ?? bySlug?.id ?? which;
      return { ok: true, command: { kind: "removeEffect", target: who.id, effectId } };
    },
  },
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.asOverride) {
      const session = runQueueSession(ctx);
      const rootSeq = ctx.state.version + 1;
      const begun = beginCommandActivity(
        session,
        stampRoot(
          {
            actor: command.target,
            rootSeq,
            wrapRoot: {
              type: "removeEffect",
              payload: command,
              perceiverMapIds: targetPerceivers(ctx.state, command.target),
              actorEntityId: command.target,
            },
          },
          ctx.env,
          ctx.authority,
        ),
        {
          command: "removeEffect",
          actor: command.target,
          targets: [command.target],
          prepared: [{ kind: "removeEffect", params: { target: command.target, effectId: command.effectId } }],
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
      const removed = applyRemoveEffect(writer, command.target, { effectId: command.effectId }, "command");
      if (!removed.ok) {
        return reject(removed.reason ?? "unknownRef", removed.detail);
      }
      return {
        perceiverMapIds: targetPerceivers(writer.working, command.target),
        actorEntityId: command.target,
        type: removed.type,
        payload: removed.payload,
      };
    });
  },
});
