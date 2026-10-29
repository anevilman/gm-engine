import { resolveMapId } from "../location.ts";
import { Session } from "../draft.ts";
import { finalize, reject, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "cancelAction",
  run: (ctx) => {
    const command = ctx.command;
    const pending = ctx.state.pending;
    if (!pending) {
      return reject("noPendingAction", "no pending action");
    }
    if (pending.rootSeq !== command.rootSeq) {
      return reject("badDecision", "rootSeq does not match the pending action");
    }
    const session = new Session(ctx.env.cmdId, ctx.state, false);
    const writer = session.begin();
    writer.set(["pending"], null);
    session.commit(writer, {
      type: "actionCancelled",
      payload: { kind: "actionCancelled", rootSeq: command.rootSeq, why: "cancelAction" },
      eventCmdId: ctx.env.cmdId,
      perceiverMapIds: unique([resolveMapId(ctx.state, pending.actor)]),
      actorEntityId: pending.actor,
      source: ctx.env.source,
      actor: ctx.env.actor,
      authority: ctx.authority,
      causedBy: pending.rootSeq,
    });
    return finalize(ctx.state, session, ctx.visibility);
  },
});
