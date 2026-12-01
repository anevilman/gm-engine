import type { Session } from "../draft.ts";
import { getStepRegistry } from "../registry.ts";
import { tracing } from "../trace.ts";
import type { CampaignPending, Step } from "../types.ts";
import { activityOf, rootActivityId } from "./activity-def.ts";
import { forbidReason } from "./before/forbid.beforeop.ts";
import { traceCollected } from "./hooks.ts";
import { expandAfter } from "./hooks/after.hook.ts";
import { applyBefore } from "./hooks/before.hook.ts";
import { reactionDecision } from "./hooks/reaction.hook.ts";
import { expandTiming } from "./hooks/timing.hook.ts";
import { resolveParams } from "./placeholders.ts";
import { stepPlaceholderCtx } from "./step-ctx.ts";
import { rejectHalt, type StepDef } from "./step-def.ts";
import { pauseFromNeedsDecision } from "./steps/needsDecision.step.ts";
import {
  bumpStepsRun,
  cancelTree,
  clonePending,
  emit,
  enqueue,
  fillIdle,
  idlePending,
  mapsFor,
  preconditions,
  traceStep,
  writeFields,
  writeOutput,
} from "./runner-ops.ts";
import { MAX_STEP_DEPTH, MAX_STEPS_PER_ACTION, type QueueHalt, type QueueOpts } from "./runner-types.ts";

export function processEntry(session: Session, opts: QueueOpts, pending: CampaignPending): QueueHalt {
  const entry = pending.queue[0];
  if (!entry) {
    return { ok: true, paused: false };
  }
  const activity = activityOf(session.working, entry.activityId);
  if (!activity || activity.fields.cancelled) {
    traceStep(session, "skip", entry.step, entry.depth, opts.actor, entry.activityId, "activity cancelled");
    pending.queue.shift();
    const writer = session.begin();
    emit(session, writer, opts, idlePending(pending), {
      type: "stepSkipped",
      payload: { kind: "stepSkipped", why: "activity cancelled", step: entry.step },
      eventCmdId: session.nextStepEventId(),
      perceiverMapIds: mapsFor(session.working, [opts.actor]),
      actorEntityId: opts.actor,
    });
    return { ok: true, paused: false };
  }
  if (entry.depth > MAX_STEP_DEPTH) {
    return rejectHalt("depthLimit", `step depth exceeds ${MAX_STEP_DEPTH}`);
  }
  const rootId = rootActivityId(session.working, entry.activityId);
  const root = activityOf(session.working, rootId);
  const already = typeof root?.fields.stepsRun === "number" ? root.fields.stepsRun : 0;
  if (already >= MAX_STEPS_PER_ACTION) {
    return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
  }

  const parentId = activity.fields.parent;
  let resolved: Step = {
    ...entry.step,
    params: resolveParams(
      entry.step.params,
      stepPlaceholderCtx(session.working, activity.fields.actor, entry.step, {
        activityId: entry.activityId,
        parentId,
        target: activity.fields.targets[0],
      }),
    ),
  };
  const alreadyResolved = (pending.resolvedStepIds ?? []).includes(entry.id);
  traceStep(session, "pop", resolved, entry.depth, activity.fields.actor, entry.activityId);
  if (session.trace !== undefined && tracing(session.trace)) {
    traceCollected(session.trace, session.working, activity.fields.actor, resolved);
  }

  if (!alreadyResolved) {
    const forbidden = forbidReason(session.working, activity.fields.actor, resolved, session.trace);
    if (forbidden) {
      return rejectHalt("invariant", forbidden);
    }
    const pre = preconditions(session.working, activity.fields.actor, resolved);
    if (!pre.ok) {
      traceStep(session, "skip", resolved, entry.depth, activity.fields.actor, entry.activityId, pre.why);
      if (opts.cancelOnPreFail) {
        cancelTree(session, opts, pending, entry.activityId, pre.why, true);
        return { ok: true, paused: false };
      }
      pending.queue.shift();
      const writer = session.begin();
      bumpStepsRun(writer, session.working, entry.activityId);
      emit(session, writer, opts, idlePending(pending), {
        type: "stepSkipped",
        payload: { kind: "stepSkipped", step: resolved, why: pre.why },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
        actorEntityId: activity.fields.actor,
      });
      return { ok: true, paused: false };
    }
    if (resolved.kind === "needsDecision") {
      pending.queue.shift();
      pending.paused = pauseFromNeedsDecision(session, resolved, entry.id, entry.activityId);
      if (session.trace !== undefined && tracing(session.trace)) {
        session.trace.record({
          kind: "pause",
          pause: "needsDecision",
          prompt: pending.paused.decision.prompt,
          decisionId: pending.paused.decision.id,
        });
      }
      const writer = session.begin();
      writeFields(writer, entry.activityId, { status: "paused" }, "activity pinned, pause not set");
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: pending.paused.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
        actorEntityId: activity.fields.actor,
      });
      return { ok: true, paused: true };
    }
  }

  const before = applyBefore(session, activity.fields.actor, resolved);
  resolved = before.step;
  pending.queue[0] = { ...entry, step: resolved };
  let handlerPush: Step[] = [];

  if (!alreadyResolved) {
    traceStep(session, "run", resolved, entry.depth, activity.fields.actor, entry.activityId);
    const writer = session.begin();
    const def = getStepRegistry<StepDef>().get(resolved.kind);
    const result = def
      ? def.run({
          session,
          writer,
          actor: activity.fields.actor,
          step: resolved,
          stepId: entry.id,
          activityId: entry.activityId,
          depth: entry.depth,
          rootSeq: opts.rootSeq,
          fortune: before.fortune,
        })
      : rejectHalt("schema", `unsupported step ${resolved.kind}`);
    if (!result.ok) {
      return result;
    }
    writeOutput(writer, entry.activityId, resolved, result.output, def);
    const ran = bumpStepsRun(writer, writer.working, entry.activityId);
    if (ran > MAX_STEPS_PER_ACTION) {
      return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
    }
    pending.resolvedStepIds = [...(pending.resolvedStepIds ?? []), entry.id];
    pending.consumedReactionEffects = [];
    if (!result.emitted) {
      emit(session, writer, opts, clonePending(pending), {
        type: result.type,
        payload: result.payload,
        eventCmdId: session.drafts.length === 0 ? session.cmdId : session.nextStepEventId(),
        perceiverMapIds: mapsFor(writer.working, result.perceiverIds),
        actorEntityId: result.actorEntityId,
      });
    } else {
      writer.set(["pending"], clonePending(pending));
      session.commit(writer, {
        type: "stepResolved",
        payload: { kind: "stepResolved", step: resolved },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
        actorEntityId: activity.fields.actor,
        causedBy: opts.causedBy ?? opts.rootSeq,
      });
    }
    result.afterCommit?.();
    handlerPush = result.push ?? [];
  }

  const latest = activityOf(session.working, entry.activityId);
  if (latest?.fields.cancelled) {
    cancelTree(session, opts, pending, entry.activityId, "cancelled", true);
    return { ok: true, paused: false };
  }

  const reaction = reactionDecision(session, activity.fields.actor, resolved, pending, { ...entry, step: resolved });
  if (reaction && "order" in reaction) {
    pending.paused = reaction.paused;
    if (session.trace !== undefined && tracing(session.trace)) {
      session.trace.record({
        kind: "pause",
        pause: "needsDecision",
        prompt: reaction.paused.decision.prompt,
        decisionId: reaction.paused.decision.id,
      });
    }
    const writer = session.begin();
    writeFields(writer, entry.activityId, { status: "paused" }, "activity pinned, pause not set");
    emit(session, writer, opts, clonePending(pending), {
      type: "decisionRequested",
      payload: { kind: "decisionRequested", decision: reaction.paused.decision },
      eventCmdId: session.nextStepEventId(),
      perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
      actorEntityId: activity.fields.actor,
    });
    return { ok: true, paused: true };
  }
  if (reaction) {
    pending.paused = reaction;
    if (session.trace !== undefined && tracing(session.trace)) {
      const decider = reaction.decision.decider;
      session.trace.record({
        kind: "reaction",
        phase: "offered",
        label: reaction.decision.prompt,
        ...(decider.kind === "controller" ? { actor: decider.entity } : {}),
      });
      session.trace.record({
        kind: "pause",
        pause: "reaction",
        prompt: reaction.decision.prompt,
        decisionId: reaction.decision.id,
      });
    }
    const writer = session.begin();
    writeFields(writer, entry.activityId, { status: "paused" }, "activity pinned, pause not set");
    emit(session, writer, opts, clonePending(pending), {
      type: "decisionRequested",
      payload: { kind: "decisionRequested", decision: reaction.decision },
      eventCmdId: session.nextStepEventId(),
      perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
      actorEntityId: activity.fields.actor,
    });
    return { ok: true, paused: true };
  }

  pending.queue.shift();
  pending.resolvedStepIds = (pending.resolvedStepIds ?? []).filter((id) => id !== entry.id);
  pending.answeredStepIds = (pending.answeredStepIds ?? []).filter((id) => id !== entry.id);
  pending.consumedReactionEffects = [];
  const afterSteps = expandAfter(session.working, activity.fields.actor, resolved, {
    activityId: entry.activityId,
    parentId,
  });
  const timing =
    resolved.kind === "turnStart" || resolved.kind === "turnEnd"
      ? expandTiming(session.working, activity.fields.actor, resolved.kind, {
          activityId: entry.activityId,
          parentId,
        })
      : [];
  if ((resolved.kind === "turnStart" || resolved.kind === "turnEnd") && session.trace !== undefined && tracing(session.trace)) {
    session.trace.record({
      kind: "timing",
      at: resolved.kind,
      actor: activity.fields.actor,
      detail: String(timing.length),
    });
  }
  const follow = [...handlerPush, ...timing, ...afterSteps];
  if (follow.length > 0) {
    enqueue(pending, entry.activityId, follow, entry.depth + 1, "front", session);
  }
  const rootAfter = activityOf(session.working, rootId);
  const ran = typeof rootAfter?.fields.stepsRun === "number" ? rootAfter.fields.stepsRun : 0;
  if (pending.queue.length + ran > MAX_STEPS_PER_ACTION) {
    return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
  }

  const writer = session.begin();
  fillIdle(session, writer, pending);
  emit(session, writer, opts, idlePending(pending), {
    type: "activityAdvanced",
    payload: { kind: "activityAdvanced", activityId: entry.activityId },
    eventCmdId: session.nextStepEventId(),
    perceiverMapIds: mapsFor(session.working, [activity.fields.actor]),
    actorEntityId: activity.fields.actor,
  });
  return { ok: true, paused: false };
}
