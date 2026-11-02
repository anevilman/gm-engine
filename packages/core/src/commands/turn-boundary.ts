import { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { collectTurnWork, turnTimingSteps } from "../rules/turn.ts";
import { beginActivity, runQueue } from "../rules/runner.ts";
import { creatureOf, finishQueue, reject, stampRoot, unique } from "../runtime.ts";
import type { Command, CommandResult } from "../types.ts";
import type { CommandRunCtx } from "./command-def.ts";

type TurnCommand = Extract<Command, { kind: "startTurn" | "endTurn" }>;

export function runTurn(ctx: CommandRunCtx & { command: TurnCommand }): CommandResult {
  const command = ctx.command;
  if (command.kind !== "startTurn" && command.kind !== "endTurn") {
    return reject("schema", "expected a turn command");
  }
  const actor = creatureOf(ctx.state, command.actor);
  if (!ctx.state.entities[command.actor]) {
    return reject("unknownRef", `unknown entity ${command.actor}`);
  }
  if (!actor) {
    return reject("invariant", `entity ${command.actor} has no turn`);
  }
  const point = command.kind === "startTurn" ? "turnStart" : "turnEnd";
  const work = collectTurnWork(ctx.state, command.actor, point);
  const session = new Session(ctx.env.cmdId, ctx.state, false);
  const rootSeq = ctx.state.version + 1;
  const writer = session.begin();
  if (command.kind === "startTurn") {
    writer.engineSet(command.actor, "fields.actions", { left: 3, reaction: true }, "actions pinned, turn reset skipped");
  }
  for (const tick of work.ticks) {
    if (tick.kind === "map") {
      writer.set(["maps", tick.entityId, "effects"], tick.effects);
    } else {
      writer.engineSet(tick.entityId, "fields.effects", tick.effects, "effects pinned, duration tick skipped");
    }
  }
  const queue = turnTimingSteps(writer.working, command.actor, point, work);
  session.commit(writer, {
    type: command.kind === "startTurn" ? "turnStarted" : "turnEnded",
    payload: { kind: command.kind === "startTurn" ? "turnStarted" : "turnEnded", actor: command.actor },
    eventCmdId: ctx.env.cmdId,
    perceiverMapIds: unique([resolveMapId(writer.working, command.actor)]),
    actorEntityId: command.actor,
    source: ctx.env.source,
    actor: ctx.env.actor,
    authority: ctx.authority,
  });
  if (queue.length === 0) {
    return finishQueue(ctx.state, session, { ok: true, paused: false }, ctx.visibility);
  }
  const begun = beginActivity(
    session,
    stampRoot({ actor: command.actor, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority),
    {
      kind: "engine-steps",
      actor: command.actor,
      targets: [command.actor],
      prepared: queue,
      preparedDone: true,
    },
  );
  if (!begun.ok) {
    return reject(begun.reason, begun.detail);
  }
  const halt = runQueue(session, stampRoot({ actor: command.actor, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
  return finishQueue(ctx.state, session, halt, ctx.visibility);
}
