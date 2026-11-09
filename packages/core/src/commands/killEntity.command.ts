import { hasAttribute, resolveMapId } from "../location.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { creatureOf, finishQueue, reject, runPatches, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { runQueue } from "../rules/runner.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

export default defineCommand({
  kind: "killEntity",
  slash: {
    usage: "/killEntity <entity>",
    parse: (tokens, state) => {
      const entityTok = tokens[0];
      if (!entityTok) {
        return { ok: false, detail: "missing entity" };
      }
      const who = resolveEntity(state, entityTok);
      if (!who.ok) {
        return who;
      }
      return { ok: true, command: { kind: "killEntity", id: who.entity.id } };
    },
  },
  run: (ctx) => {
    const command = ctx.command;
    const entity = creatureOf(ctx.state, command.id);
    if (!ctx.state.entities[command.id]) {
      return reject("unknownRef", `unknown entity ${command.id}`);
    }
    if (!entity) {
      return reject("invariant", `cannot kill ${ctx.state.entities[command.id]?.kind} ${command.id}`);
    }
    if (ctx.asOverride) {
      return runPatches(ctx, (writer) => {
        if (!hasAttribute(entity, "dead")) {
          writer.engineSet(
            command.id,
            "fields.attributes",
            { ...entity.fields.attributes, dead: true },
            "attributes pinned, dead not added",
          );
        }
        return {
          perceiverMapIds: unique([resolveMapId(writer.working, command.id)]),
          actorEntityId: command.id,
          type: "killEntity",
          payload: command,
        };
      });
    }
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    const begun = beginCommandActivity(
      session,
      stampRoot(
        {
          actor: command.id,
          rootSeq,
          wrapRoot: {
            type: "killEntity",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.id)]),
            actorEntityId: command.id,
          },
        },
        ctx.env,
        ctx.authority,
      ),
      {
        command: "killEntity",
        actor: command.id,
        targets: [command.id],
        prepared: [{ kind: "die", params: { target: command.id } }],
        preparedDone: true,
      },
    );
    if (!begun.ok) {
      return reject(begun.reason, begun.detail);
    }
    const halt = runQueue(session, stampRoot({ actor: command.id, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
