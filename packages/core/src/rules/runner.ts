import type { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { getActivityRegistry } from "../registry.ts";
import type { ActivityFields, ActivityKind, RejectReason, Step } from "../types.ts";
import { activityStartStep, forbidReason } from "./before/forbid.beforeop.ts";
import { makeActivityEntity, nextActivityId } from "./activity-spawn.ts";
import { hydrateAtoms } from "./hydrate.ts";
import type { ActivityDef } from "./activity-def.ts";
import { processEntry } from "./process-entry.ts";
import { rejectHalt } from "./step-def.ts";
import {
  cancelTree,
  clonePending,
  emit,
  enqueue,
  fillIdle,
  fillOne,
  getPending,
  idlePending,
  mapsFor,
  nestingDepth,
  resetStepSeq,
  traceActivity,
  writeFields,
} from "./runner-ops.ts";
import { MAX_STEPS_PER_ACTION, type QueueHalt, type QueueOpts } from "./runner-types.ts";

export { MAX_STEP_DEPTH, MAX_STEPS_PER_ACTION } from "./runner-types.ts";
export type { QueueHalt, QueueOpts } from "./runner-types.ts";
export { validateAtom } from "./runner-ops.ts";

export function runQueue(session: Session, opts: QueueOpts): QueueHalt {
  resetStepSeq();
  if (opts.wrapRoot && session.drafts.length === 0) {
    const pending = getPending(session);
    const writer = session.begin();
    emit(session, writer, opts, clonePending(pending), {
      type: opts.wrapRoot.type,
      payload: opts.wrapRoot.payload,
      eventCmdId: session.cmdId,
      perceiverMapIds: opts.wrapRoot.perceiverMapIds,
      actorEntityId: opts.wrapRoot.actorEntityId,
    });
  }

  let guard = 0;
  while (guard < MAX_STEPS_PER_ACTION + 8) {
    guard += 1;
    const pending = clonePending(getPending(session));
    if (pending.paused) {
      return { ok: true, paused: true };
    }
    const filler = session.begin();
    fillIdle(session, filler, pending);
    if (filler.patches.length > 0) {
      emit(session, filler, opts, idlePending(pending), {
        type: "activityAdvanced",
        payload: { kind: "activityAdvanced" },
        eventCmdId: session.drafts.length === 0 ? session.cmdId : session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [opts.actor]),
        actorEntityId: opts.actor,
      });
      continue;
    }
    if (pending.queue.length === 0) {
      if (session.working.pending !== null) {
        const writer = session.begin();
        writer.set(["pending"], null);
        session.commit(writer, {
          type: "stepResolved",
          payload: { kind: "stepResolved", why: "queue empty" },
          eventCmdId: session.nextStepEventId(),
          perceiverMapIds: mapsFor(session.working, [opts.actor]),
          actorEntityId: opts.actor,
          causedBy: opts.causedBy ?? opts.rootSeq,
        });
      }
      return { ok: true, paused: false };
    }
    const halt = processEntry(session, opts, pending);
    if (!halt.ok || halt.paused) {
      return halt;
    }
  }
  return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
}

export function cancelRest(session: Session, opts: QueueOpts, why: string): void {
  const pending = getPending(session);
  const front = pending.queue[0] ?? (pending.paused ? { activityId: pending.paused.activityId } : undefined);
  if (front) {
    cancelTree(session, opts, pending, front.activityId, why, false);
    return;
  }
  const writer = session.begin();
  writer.set(["pending"], null);
  session.commit(writer, {
    type: "actionCancelled",
    payload: { kind: "actionCancelled", rootSeq: opts.rootSeq, why },
    eventCmdId: session.nextStepEventId(),
    perceiverMapIds: mapsFor(session.working, [opts.actor]),
    actorEntityId: opts.actor,
    causedBy: opts.rootSeq,
  });
}

export function removeActivityTree(session: Session, opts: QueueOpts, activityId: string, why: string): void {
  const pending = getPending(session);
  cancelTree(session, opts, pending, activityId, why, false);
}

export interface BeginActivityArgs {
  kind: ActivityKind | "command" | string;
  command?: string;
  actor: string;
  targets: string[];
  params?: Record<string, unknown>;
  parent?: string;
  prepared?: Step[];
  preparedDone?: boolean;
}

export function beginActivity(session: Session, opts: QueueOpts, args: BeginActivityArgs): { ok: true; activityId: string } | { ok: false; reason: RejectReason; detail: string } {
  if (args.kind === "command") {
    if (!args.command) {
      return { ok: false, reason: "schema", detail: "command-owned activity needs a command kind" };
    }
  } else {
    const def = getActivityRegistry<ActivityDef>().get(args.kind);
    if (!def) {
      return { ok: false, reason: "schema", detail: `unknown activity ${args.kind}` };
    }
  }
  const forbidden = forbidReason(session.working, args.actor, activityStartStep(args.kind, args.actor, args.targets), session.trace);
  if (forbidden) {
    return { ok: false, reason: "invariant", detail: forbidden };
  }
  const writer = session.begin();
  opts.beforeRoot?.(writer);
  const activityId = nextActivityId(writer, session.cmdId);
  traceActivity(session, "start", String(args.kind), args.actor, activityId);
  const mapId = writer.working.maps[args.actor] && !writer.working.entities[args.actor]
    ? args.actor
    : (resolveMapId(writer.working, args.actor) ?? writer.working.worldMapId);
  const entity = makeActivityEntity({
    id: activityId,
    kind: args.kind,
    command: args.command,
    actor: args.actor,
    targets: args.targets,
    parent: args.parent,
    rootSeq: opts.rootSeq,
    mapId,
    params: args.params,
  });
  if (args.preparedDone) {
    (entity.fields as ActivityFields).done = true;
  }
  writer.set(["entities", activityId], entity);
  const pending = getPending(session);
  if (args.prepared && args.prepared.length > 0) {
    enqueue(
      pending,
      activityId,
      args.prepared,
      args.parent ? nestingDepth(writer.working, args.parent) + 1 : 0,
      args.parent ? "front" : "back",
      session,
    );
  } else {
    fillOne(session, writer, pending, activityId, args.parent ? nestingDepth(writer.working, args.parent) + 1 : 0, args.parent ? "resume" : "back");
  }
  if (args.parent) {
    writeFields(writer, args.parent, { status: "waiting" }, "activity pinned, waiting not set");
  }
  writer.set(["pending"], clonePending(pending));
  if (opts.wrapRoot) {
    emit(session, writer, opts, clonePending(pending), {
      type: opts.wrapRoot.type,
      payload: opts.wrapRoot.payload,
      eventCmdId: session.cmdId,
      perceiverMapIds: opts.wrapRoot.perceiverMapIds,
      actorEntityId: opts.wrapRoot.actorEntityId,
    });
  } else {
    emit(session, writer, opts, clonePending(pending), {
      type: "activityStarted",
      payload: {
        kind: "activityStarted",
        activityId,
        activity: args.kind,
        ...(args.command ? { command: args.command } : {}),
        actor: args.actor,
        targets: args.targets,
      },
      eventCmdId: session.drafts.length === 0 ? session.cmdId : session.nextStepEventId(),
      perceiverMapIds: mapsFor(writer.working, [args.actor, ...args.targets]),
      actorEntityId: args.actor,
    });
  }
  return { ok: true, activityId };
}

export { hydrateAtoms };
