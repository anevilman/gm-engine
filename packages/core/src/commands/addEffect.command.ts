import { applyAddEffect } from "../rules/effects.ts";
import { runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runPatches, runQueueSession, stampRoot, targetPerceivers } from "../runtime.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "addEffect",
  slash: {
    usage: "/addEffect <bearer> <slug> [value]",
    parse: (tokens, state) => {
      const entityTok = tokens[0];
      const slug = tokens[1];
      if (!entityTok || !slug) {
        return { ok: false, detail: "missing bearer or slug" };
      }
      const who = resolveBearer(state, entityTok);
      if (!who.ok) {
        return who;
      }
      if (slug.startsWith("{")) {
        try {
          const effect = JSON.parse(slug) as { slug: string; value?: number };
          return { ok: true, command: { kind: "addEffect", target: who.id, effect } };
        } catch {
          return { ok: false, detail: "effect JSON is invalid" };
        }
      }
      const valueTok = tokens[2];
      const effect: { slug: string; value?: number } = { slug };
      if (valueTok !== undefined) {
        const value = Number(valueTok);
        if (!Number.isFinite(value)) {
          return { ok: false, detail: "effect value must be a number" };
        }
        effect.value = value;
      }
      return { ok: true, command: { kind: "addEffect", target: who.id, effect } };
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
              type: "addEffect",
              payload: command,
              perceiverMapIds: targetPerceivers(ctx.state, command.target),
              actorEntityId: command.target,
            },
          },
          ctx.env,
          ctx.authority,
        ),
        {
          command: "addEffect",
          actor: command.target,
          targets: [command.target],
          prepared: [{ kind: "addEffect", params: { target: command.target, effect: command.effect } }],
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
      const added = applyAddEffect(writer, command.target, command.effect, `eff_${ctx.env.cmdId}`);
      if (!added.ok) {
        return reject(added.reason ?? "schema", added.detail);
      }
      return {
        perceiverMapIds: targetPerceivers(writer.working, command.target),
        actorEntityId: command.target,
        type: added.type,
        payload: added.payload,
      };
    });
  },
});
