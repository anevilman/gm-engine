import type { DraftWriter, Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { getActivityRegistry, getCommandRegistry, getStepRegistry } from "../registry.ts";
import {
  type ActivityFields,
  type Actor,
  type Authority,
  type CampaignPending,
  type QueueEntry,
  type RejectReason,
  type Source,
  type Step,
  type StepAtom,
  type StepKind,
  type WorldState,
} from "../types.ts";
import type { CommandDef } from "../commands/command-def.ts";
import type { ActivityDef, ActivityView, RunResult } from "./activity-def.ts";
import { activityOf, activityView, childrenOf, rootActivityId } from "./activity-def.ts";
import { makeActivityEntity, nextActivityId } from "./activity-spawn.ts";
import { activityStartStep, forbidReason } from "./before/forbid.beforeop.ts";
import { traceCollected } from "./hooks.ts";
import { summarizeParams, tracing } from "../trace.ts";
import { expandAfter } from "./hooks/after.hook.ts";
import { expandTiming } from "./hooks/timing.hook.ts";
import { applyBefore } from "./hooks/before.hook.ts";
import { reactionDecision } from "./hooks/reaction.hook.ts";
import { hydrateAtoms } from "./hydrate.ts";
import { resolveParams } from "./placeholders.ts";
import { pauseFromNeedsDecision } from "./steps/needsDecision.step.ts";
import { stepPlaceholderCtx } from "./step-ctx.ts";
import { rejectHalt, type StepDef } from "./step-def.ts";
import type { ActivityKind } from "../types.ts";

export const MAX_STEPS_PER_ACTION = 200;
export const MAX_STEP_DEPTH = 16;

export type QueueHalt = { ok: true; paused: boolean } | { ok: false; reason: RejectReason; detail: string };

export interface QueueOpts {
  actor: string;
  rootSeq: number;
  wrapRoot?: { type: string; payload: unknown; perceiverMapIds: string[]; actorEntityId?: string };
  /** Patches on the root event, before the activity entity is written. */
  beforeRoot?: (writer: DraftWriter) => void;
  causedBy?: number;
  cancelOnPreFail?: boolean;
  rootSource?: Source;
  rootActor?: Actor;
  rootAuthority?: Authority;
}

function unique(ids: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (id && !out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

function mapRef(state: WorldState, id: string): string | null {
  if (state.maps[id] && !state.entities[id]) {
    return id;
  }
  return resolveMapId(state, id);
}

function mapsFor(state: WorldState, ids: readonly string[]): string[] {
  return unique(ids.map((id) => mapRef(state, id) ?? state.worldMapId));
}

function clonePending(pending: CampaignPending): CampaignPending {
  return JSON.parse(JSON.stringify(pending)) as CampaignPending;
}

function idlePending(pending: CampaignPending): CampaignPending | null {
  if (pending.queue.length === 0 && pending.paused === undefined) {
    return null;
  }
  return clonePending(pending);
}

function getPending(session: Session): CampaignPending {
  return session.working.pending ?? { queue: [] };
}

export function validateAtom(atom: StepAtom, allowed: StepKind[], bounds?: Record<string, unknown>): string | null {
  if (!allowed.includes(atom.kind)) {
    return `kind ${atom.kind} is not allowed`;
  }
  const def = getStepRegistry<StepDef>().get(atom.kind);
  if (!def?.validate) {
    return null;
  }
  return def.validate(atom, bounds);
}

function preconditions(state: WorldState, actor: string, step: Step): { ok: true } | { ok: false; why: string } {
  const def = getStepRegistry<StepDef>().get(step.kind);
  if (!def?.preconditions) {
    return { ok: false, why: `unknown step ${step.kind}` };
  }
  return def.preconditions(state, actor, step);
}

function traceActivity(session: Session, phase: "start" | "end", activity: string, actor: string, id: string): void {
  if (session.trace === undefined || !tracing(session.trace)) {
    return;
  }
  session.trace.record({ kind: "activity", phase, activity, actor, id });
}

function traceStep(
  session: Session,
  phase: "pop" | "run" | "skip",
  step: Step,
  depth: number,
  actor: string,
  activityId: string,
  why?: string,
): void {
  if (session.trace === undefined || !tracing(session.trace)) {
    return;
  }
  const params = summarizeParams(step.params);
  session.trace.record({
    kind: "step",
    phase,
    step: step.kind,
    depth,
    actor,
    activityId,
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(why ? { why } : {}),
  });
}

function emit(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  opts: QueueOpts,
  pending: CampaignPending | null,
  meta: {
    type: string;
    payload: unknown;
    eventCmdId: string;
    perceiverMapIds: string[];
    actorEntityId?: string;
  },
): void {
  writer.set(["pending"], pending);
  const causedBy = opts.causedBy ?? (session.drafts.length > 0 ? opts.rootSeq : undefined);
  const isRoot = session.drafts.length === 0;
  session.commit(writer, {
    ...meta,
    causedBy,
    source: isRoot ? opts.rootSource : "engine",
    actor: isRoot ? opts.rootActor : { kind: "engine" },
    authority: isRoot ? opts.rootAuthority : "engine",
  });
}

let stepSeq = 0;

function nextEntryId(session: Session, prefix: string): string {
  stepSeq += 1;
  return `${session.cmdId}_${prefix}${stepSeq}`;
}

/** `front` for a child, `back` for a new top-level activity, `resume` to stay ahead of actors waiting behind. */
function enqueue(
  pending: CampaignPending,
  activityId: string,
  steps: readonly Step[],
  depth: number,
  where: "front" | "back" | "resume",
  session: Session,
): void {
  const entries: QueueEntry[] = steps.map((step) => ({
    activityId,
    step,
    depth,
    id: nextEntryId(session, "q"),
  }));
  if (where === "front") {
    pending.queue = [...entries, ...pending.queue];
    return;
  }
  if (where === "back") {
    pending.queue.push(...entries);
    return;
  }
  const split = pending.queue.findIndex((entry) => entry.activityId !== activityId);
  if (split === -1) {
    pending.queue.push(...entries);
    return;
  }
  pending.queue = [...pending.queue.slice(0, split), ...entries, ...pending.queue.slice(split)];
}

function writeFields(writer: ReturnType<Session["begin"]>, activityId: string, patch: Record<string, unknown>, note: string): void {
  const entity = activityOf(writer.working, activityId);
  if (!entity) {
    return;
  }
  writer.engineSet(activityId, "fields", { ...entity.fields, ...patch }, note);
}

function writeOutput(writer: ReturnType<Session["begin"]>, activityId: string, step: Step, output: unknown, def: StepDef | undefined): void {
  const key = step.as ?? step.kind;
  let value = output ?? { ok: true };
  if (def?.output) {
    const parsed = def.output.safeParse(value);
    if (parsed.success) {
      value = parsed.data;
    }
  }
  writer.engineSet(activityId, `fields.${key}`, value, `${key} pinned, output not stored`);
}

function removeEntity(writer: ReturnType<Session["begin"]>, id: string): void {
  writer.del(["entities", id]);
}

function dropActivitySteps(pending: CampaignPending, activityId: string): void {
  pending.queue = pending.queue.filter((entry) => entry.activityId !== activityId);
}

function descendantIds(state: WorldState, parentId: string): string[] {
  const out: string[] = [];
  const walk = (id: string): void => {
    for (const child of childrenOf(state, id)) {
      out.push(child.id);
      walk(child.id);
    }
  };
  walk(parentId);
  return out;
}

function restoreParent(writer: ReturnType<Session["begin"]>, parentId: string | undefined): void {
  if (!parentId) {
    return;
  }
  const parent = activityOf(writer.working, parentId);
  if (!parent || parent.fields.status !== "waiting") {
    return;
  }
  const leftover = childrenOf(writer.working, parentId).filter((child) => child.fields.done !== true && !child.fields.cancelled);
  if (leftover.length === 0) {
    writeFields(writer, parentId, { status: "running" }, "activity pinned, status not restored");
  }
}

function applyRunResult(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  pending: CampaignPending,
  activityId: string,
  result: RunResult,
  depth: number,
  place?: "front" | "back" | "resume",
): void {
  const entity = activityOf(writer.working, activityId);
  if (!entity) {
    return;
  }
  const where = place ?? (entity.fields.parent !== undefined ? "front" : "resume");
  if (result.do && result.do.length > 0) {
    enqueue(pending, activityId, result.do, depth, where, session);
  }
  if ("done" in result && result.done) {
    writeFields(writer, activityId, { done: true, status: "running" }, "activity pinned, done not set");
  } else if ("next" in result) {
    writeFields(writer, activityId, { step: result.next }, "activity pinned, step not advanced");
  }
}

function callRun(_entityId: string, view: ActivityView, step: number): RunResult {
  if (view.kind === "command") {
    const def = getCommandRegistry<CommandDef>().get(view.command ?? "");
    if (!def?.steps) {
      return { done: true };
    }
    return def.steps(view, step) ?? { done: true };
  }
  const def = getActivityRegistry<ActivityDef>().get(view.kind);
  if (!def) {
    return { done: true };
  }
  const result = def.run(view, step);
  return result ?? { done: true };
}

function fillOne(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  pending: CampaignPending,
  activityId: string,
  depth: number,
  place?: "front" | "back" | "resume",
): void {
  const entity = activityOf(writer.working, activityId);
  if (!entity) {
    return;
  }
  if (entity.fields.status === "waiting" || entity.fields.status === "paused") {
    return;
  }
  const hasQueued = pending.queue.some((entry) => entry.activityId === activityId);
  if (hasQueued) {
    return;
  }
  if (entity.fields.done) {
    const parent = entity.fields.parent;
    traceActivity(session, "end", String(entity.fields.kind), entity.fields.actor, activityId);
    removeEntity(writer, activityId);
    restoreParent(writer, parent);
    return;
  }
  const view = activityView(activityOf(writer.working, activityId)!);
  const result = callRun(activityId, view, view.step);
  applyRunResult(session, writer, pending, activityId, result, depth, place);
  const after = activityOf(writer.working, activityId);
  if (after?.fields.done && !pending.queue.some((entry) => entry.activityId === activityId)) {
    const parent = after.fields.parent;
    traceActivity(session, "end", String(after.fields.kind), after.fields.actor, activityId);
    removeEntity(writer, activityId);
    restoreParent(writer, parent);
  }
}

function fillIdle(session: Session, writer: ReturnType<Session["begin"]>, pending: CampaignPending): void {
  const ids = Object.keys(session.working.entities)
    .filter((id) => activityOf(session.working, id))
    .sort();
  for (const id of ids) {
    const entity = activityOf(writer.working, id);
    if (!entity) {
      continue;
    }
    const nesting = nestingDepth(writer.working, id);
    fillOne(session, writer, pending, id, nesting);
  }
}

function nestingDepth(state: WorldState, activityId: string): number {
  let depth = 0;
  let current = activityOf(state, activityId);
  const seen = new Set<string>();
  while (current?.fields.parent) {
    if (seen.has(current.id)) {
      break;
    }
    seen.add(current.id);
    depth += 1;
    current = activityOf(state, current.fields.parent);
  }
  return depth;
}

function bumpStepsRun(writer: ReturnType<Session["begin"]>, state: WorldState, activityId: string): number {
  const rootId = rootActivityId(state, activityId);
  const root = activityOf(writer.working, rootId);
  const next = (typeof root?.fields.stepsRun === "number" ? root.fields.stepsRun : 0) + 1;
  if (root) {
    writeFields(writer, rootId, { stepsRun: next }, "activity pinned, stepsRun not updated");
  }
  return next;
}

function cancelTree(session: Session, opts: QueueOpts, pending: CampaignPending, activityId: string, why: string, callRunOnce: boolean): void {
  const writer = session.begin();
  const ids = [activityId, ...descendantIds(writer.working, activityId)];
  if (pending.paused && ids.includes(pending.paused.activityId)) {
    delete pending.paused;
  }
  for (const id of ids) {
    dropActivitySteps(pending, id);
    const entity = activityOf(writer.working, id);
    if (!entity) {
      continue;
    }
    writeFields(writer, id, { cancelled: true }, "activity pinned, cancel skipped");
  }
  if (callRunOnce) {
    const entity = activityOf(writer.working, activityId);
    if (entity) {
      const view = activityView(entity);
      const result = callRun(activityId, view, view.step);
      applyRunResult(session, writer, pending, activityId, result, nestingDepth(writer.working, activityId));
    }
  }
  for (const id of ids) {
    const entity = activityOf(writer.working, id);
    if (!entity) {
      continue;
    }
    const parent = entity.fields.parent;
    if (!pending.queue.some((entry) => entry.activityId === id)) {
      traceActivity(session, "end", String(entity.fields.kind), entity.fields.actor, id);
      removeEntity(writer, id);
      restoreParent(writer, parent);
    }
  }
  emit(session, writer, opts, idlePending(pending), {
    type: "actionCancelled",
    payload: { kind: "actionCancelled", activityId, why },
    eventCmdId: session.nextStepEventId(),
    perceiverMapIds: mapsFor(session.working, [opts.actor]),
    actorEntityId: opts.actor,
  });
}

function processEntry(session: Session, opts: QueueOpts, pending: CampaignPending): QueueHalt {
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

export function runQueue(session: Session, opts: QueueOpts): QueueHalt {
  stepSeq = 0;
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
