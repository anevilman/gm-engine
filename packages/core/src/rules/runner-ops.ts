import type { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { getActivityRegistry, getCommandRegistry, getStepRegistry } from "../registry.ts";
import { summarizeParams, tracing } from "../trace.ts";
import type { CommandDef } from "../commands/command-def.ts";
import type { CampaignPending, QueueEntry, Step, StepAtom, StepKind, WorldState } from "../types.ts";
import { activityOf, activityView, childrenOf, rootActivityId, type ActivityDef, type ActivityView, type RunResult } from "./activity-def.ts";
import type { StepDef } from "./step-def.ts";
import type { QueueOpts } from "./runner-types.ts";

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

export function mapsFor(state: WorldState, ids: readonly string[]): string[] {
  return unique(ids.map((id) => mapRef(state, id) ?? state.worldMapId));
}

export function clonePending(pending: CampaignPending): CampaignPending {
  return JSON.parse(JSON.stringify(pending)) as CampaignPending;
}

export function idlePending(pending: CampaignPending): CampaignPending | null {
  if (pending.queue.length === 0 && pending.paused === undefined) {
    return null;
  }
  return clonePending(pending);
}

export function getPending(session: Session): CampaignPending {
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

export function preconditions(state: WorldState, actor: string, step: Step): { ok: true } | { ok: false; why: string } {
  const def = getStepRegistry<StepDef>().get(step.kind);
  if (!def?.preconditions) {
    return { ok: false, why: `unknown step ${step.kind}` };
  }
  return def.preconditions(state, actor, step);
}

export function traceActivity(session: Session, phase: "start" | "end", activity: string, actor: string, id: string): void {
  if (session.trace === undefined || !tracing(session.trace)) {
    return;
  }
  session.trace.record({ kind: "activity", phase, activity, actor, id });
}

export function traceStep(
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

export function emit(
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
export function enqueue(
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

export function writeFields(writer: ReturnType<Session["begin"]>, activityId: string, patch: Record<string, unknown>, note: string): void {
  const entity = activityOf(writer.working, activityId);
  if (!entity) {
    return;
  }
  writer.engineSet(activityId, "fields", { ...entity.fields, ...patch }, note);
}

export function writeOutput(writer: ReturnType<Session["begin"]>, activityId: string, step: Step, output: unknown, def: StepDef | undefined): void {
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

export function fillOne(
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

export function fillIdle(session: Session, writer: ReturnType<Session["begin"]>, pending: CampaignPending): void {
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

export function nestingDepth(state: WorldState, activityId: string): number {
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

export function bumpStepsRun(writer: ReturnType<Session["begin"]>, state: WorldState, activityId: string): number {
  const rootId = rootActivityId(state, activityId);
  const root = activityOf(writer.working, rootId);
  const next = (typeof root?.fields.stepsRun === "number" ? root.fields.stepsRun : 0) + 1;
  if (root) {
    writeFields(writer, rootId, { stepsRun: next }, "activity pinned, stepsRun not updated");
  }
  return next;
}

export function cancelTree(session: Session, opts: QueueOpts, pending: CampaignPending, activityId: string, why: string, callRunOnce: boolean): void {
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

export function resetStepSeq(): void {
  stepSeq = 0;
}
