import type { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { getStepRegistry } from "../registry.ts";
import {
  WORLD_MAP_ID,
  type Actor,
  type Authority,
  type Degree,
  type PendingAction,
  type RejectReason,
  type Source,
  type Step,
  type StepAtom,
  type StepKind,
  type WorldState,
} from "../types.ts";
import { expandAfter } from "./hooks/after.hook.ts";
import { applyBefore } from "./hooks/before.hook.ts";
import { reactionDecision } from "./hooks/reaction.hook.ts";
import { hydrateAtoms } from "./hydrate.ts";
import { resolveParams } from "./placeholders.ts";
import { pauseFromNeedsDecision } from "./steps/needsDecision.step.ts";
import { stepPlaceholderCtx } from "./step-ctx.ts";
import { rejectHalt, type StepDef } from "./step-def.ts";

export const MAX_STEPS_PER_ACTION = 200;
export const MAX_STEP_DEPTH = 16;

export type QueueHalt = { ok: true; paused: boolean } | { ok: false; reason: RejectReason; detail: string };

export interface QueueOpts {
  actor: string;
  rootSeq: number;
  queue?: Step[];
  wrapRoot?: { type: string; payload: unknown; perceiverMapIds: string[]; actorEntityId?: string };
  /** When set, every event of this command is causedBy this seq (resolveDecision / cancel). */
  causedBy?: number;
  /** If the next step's preconditions fail, cancel the rest of the action. */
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
  return unique(ids.map((id) => mapRef(state, id) ?? WORLD_MAP_ID));
}

function clonePending(pending: PendingAction): PendingAction {
  return JSON.parse(JSON.stringify(pending)) as PendingAction;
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

function selectFollowups(step: Step, outcome: Degree | undefined): Step[] {
  const on = step.on;
  if (!on) {
    return [];
  }
  const out: Step[] = [];
  if (outcome && on[outcome]) {
    out.push(...on[outcome]);
  }
  if (outcome === "success" || outcome === "critSuccess") {
    if (on.hit) {
      out.push(...on.hit);
    }
  }
  if (outcome === "failure" || outcome === "critFailure") {
    if (on.miss) {
      out.push(...on.miss);
    }
  }
  if (on.always) {
    out.push(...on.always);
  }
  return out;
}

function depthOk(steps: readonly Step[]): boolean {
  for (const step of steps) {
    if (step.depth > MAX_STEP_DEPTH) {
      return false;
    }
    if (step.on) {
      for (const kids of Object.values(step.on)) {
        if (kids && !depthOk(kids)) {
          return false;
        }
      }
    }
  }
  return true;
}

function emit(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  opts: QueueOpts,
  pending: PendingAction | null,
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

export function runQueue(session: Session, opts: QueueOpts): QueueHalt {
  let pending: PendingAction =
    session.working.pending ??
    ({
      rootSeq: opts.rootSeq,
      actor: opts.actor,
      queue: opts.queue ? (JSON.parse(JSON.stringify(opts.queue)) as Step[]) : [],
      stepsRun: 0,
    } satisfies PendingAction);
  if (opts.queue && session.working.pending === null) {
    pending = {
      rootSeq: opts.rootSeq,
      actor: opts.actor,
      queue: JSON.parse(JSON.stringify(opts.queue)) as Step[],
      stepsRun: 0,
    };
  }

  if (opts.wrapRoot) {
    const writer = session.begin();
    emit(session, writer, opts, clonePending(pending), {
      type: opts.wrapRoot.type,
      payload: opts.wrapRoot.payload,
      eventCmdId: session.cmdId,
      perceiverMapIds: opts.wrapRoot.perceiverMapIds,
      actorEntityId: opts.wrapRoot.actorEntityId,
    });
  }

  let cancelOnPreFail = opts.cancelOnPreFail === true;
  while (pending.queue.length > 0) {
    if (pending.stepsRun >= MAX_STEPS_PER_ACTION) {
      return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
    }
    const step = pending.queue[0];
    if (!step) {
      break;
    }
    if (step.depth > MAX_STEP_DEPTH || !depthOk([step])) {
      return rejectHalt("depthLimit", `step depth exceeds ${MAX_STEP_DEPTH}`);
    }

    const resolved: Step = {
      ...step,
      params: resolveParams(step.params, stepPlaceholderCtx(session.working, pending.actor, step)),
    };

    const pre = preconditions(session.working, pending.actor, resolved);
    if (!pre.ok) {
      if (cancelOnPreFail) {
        cancelRest(session, opts, pre.why);
        return { ok: true, paused: false };
      }
      pending.queue.shift();
      pending.stepsRun += 1;
      const writer = session.begin();
      const rest = pending.queue.length === 0 ? null : clonePending(pending);
      emit(session, writer, opts, rest, {
        type: "stepSkipped",
        payload: { kind: "stepSkipped", step: resolved, why: pre.why },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      if (rest === null) {
        pending = { ...pending, queue: [] };
      }
      continue;
    }

    cancelOnPreFail = false;
    if (resolved.kind === "needsDecision") {
      pending.queue.shift();
      pending.paused = pauseFromNeedsDecision(session, resolved);
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: pending.paused.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }

    const skipIwr = (pending.answeredStepIds ?? []).includes(step.id) && resolved.params["afterIwr"] !== undefined;
    const before = applyBefore(session, pending.actor, resolved, skipIwr);
    pending.queue[0] = { ...step, params: resolved.params };
    const reaction = reactionDecision(session, pending.actor, resolved, pending);
    if (reaction && "order" in reaction) {
      pending.paused = reaction.paused;
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: reaction.paused.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }
    if (reaction) {
      pending.paused = reaction;
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: reaction.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }

    const writer = session.begin();
    const def = getStepRegistry<StepDef>().get(resolved.kind);
    const result = def
      ? def.run({ session, writer, actor: pending.actor, step: resolved, rootSeq: opts.rootSeq, fortune: before.fortune })
      : rejectHalt("schema", `unsupported step ${resolved.kind}`);
    if (!result.ok) {
      return result;
    }

    pending.queue.shift();
    pending.stepsRun += 1;
    const follow = selectFollowups(step, result.outcome);
    const afterSteps = expandAfter(writer.working, pending.actor, resolved);
    const pushed = [...(result.push ?? []), ...follow];
    pending.queue = [...afterSteps, ...pushed, ...pending.queue];
    if (pending.queue.length + pending.stepsRun > MAX_STEPS_PER_ACTION) {
      return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
    }
    if (!depthOk(pending.queue)) {
      return rejectHalt("depthLimit", `step depth exceeds ${MAX_STEP_DEPTH}`);
    }

    const nextPending = pending.queue.length === 0 ? null : clonePending(pending);
    if (!result.emitted) {
      emit(session, writer, opts, nextPending, {
        type: result.type,
        payload: result.payload,
        eventCmdId: session.drafts.length === 0 ? session.cmdId : session.nextStepEventId(),
        perceiverMapIds: mapsFor(writer.working, result.perceiverIds),
        actorEntityId: result.actorEntityId,
      });
    } else if (nextPending === null || session.working.pending !== nextPending) {
      const extra = session.begin();
      extra.set(["pending"], nextPending);
      session.commit(extra, {
        type: "stepResolved",
        payload: { kind: "stepResolved", step: resolved },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
        causedBy: opts.causedBy ?? opts.rootSeq,
      });
    }
    result.afterCommit?.();
    if (nextPending === null) {
      return { ok: true, paused: false };
    }
  }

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

export function cancelRest(session: Session, opts: QueueOpts, why: string): void {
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

export { hydrateAtoms };
