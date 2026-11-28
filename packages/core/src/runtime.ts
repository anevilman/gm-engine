import { canonicalJson, normalizeState } from "./canonical.ts";
import type { CommandRunCtx } from "./commands/command-def.ts";
import { DraftWriter, Session, type EventDraft } from "./draft.ts";
import { hardInvariants } from "./invariants.ts";
import { perceiversFor, resolveMapId } from "./location.ts";
import { applyPatches } from "./patch.ts";
import { policy } from "./policy.ts";
import type { QueueHalt, QueueOpts } from "./rules/runner.ts";
import { runQueue } from "./rules/runner.ts";
import { compactPayload, tracing } from "./trace.ts";
import {
  WORLD_MAP_ID,
  type Actor,
  type Authority,
  type Command,
  type CommandEnvelope,
  type CommandResult,
  type GameEvent,
  type RejectReason,
  type Source,
  type Visibility,
  type WorldState,
  cmdId,
} from "./types.ts";
import { creatureOf } from "./rules/actors.ts";

export { creatureOf };

const BLOCKED_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const STAT_NOTE = /\d+\s*(hp|ac|dc)\b/gi;

export const EDITABLE_MAP_KEYS = new Set([
  "name",
  "kind",
  "grid",
  "background",
  "notes",
  "prompt",
  "description",
  "generationTags",
]);

export const NOT_OVERRIDABLE = new Set<Command["kind"]>([
  "startActivity",
  "damage",
  "resolveDecision",
  "cancelAction",
]);

export function reject(reason: RejectReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

export function unique(ids: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (id && !out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

/** Map targets are their own perceiver map. Entities keep resolveMapId. */
export function targetPerceivers(state: WorldState, target: string): string[] {
  if (state.maps[target] && !state.entities[target]) {
    return unique([target]);
  }
  return unique([resolveMapId(state, target)]);
}

export function notesLint(text: string): string[] {
  const matches = text.match(STAT_NOTE);
  if (!matches) {
    return [];
  }
  return matches.map((match) => `notes contain a stat-like number: "${match}"`);
}

export function authorityFor(actor: Actor, asOverride: boolean): Authority {
  if (asOverride) {
    return "override";
  }
  if (actor.kind === "gm") {
    return "gm";
  }
  if (actor.kind === "player") {
    return "player";
  }
  if (actor.kind === "ai") {
    return "ai";
  }
  return "engine";
}

export function splitPath(path: string): string[] | null {
  const parts = path.split(".");
  if (parts.length === 0 || parts.some((part) => part.length === 0 || BLOCKED_SEGMENTS.has(part))) {
    return null;
  }
  return parts;
}

export function controllerFor(actor: Actor): { kind: "player"; playerId: string } | { kind: "gm" } {
  if (actor.kind === "player") {
    return { kind: "player", playerId: actor.pcId };
  }
  return { kind: "gm" };
}

export function wouldCycle(state: WorldState, startId: string): boolean {
  const seen = new Set<string>();
  let current = startId;
  while (true) {
    const entity = state.entities[current];
    if (!entity || entity.location.kind !== "carried") {
      return false;
    }
    if (seen.has(entity.location.by)) {
      return true;
    }
    seen.add(current);
    current = entity.location.by;
  }
}

export function isDescendant(state: WorldState, ancestorId: string, nodeId: string): boolean {
  const seen = new Set<string>();
  let current: string | null = nodeId;
  while (current !== null) {
    if (current === ancestorId) {
      return true;
    }
    if (seen.has(current)) {
      return true;
    }
    seen.add(current);
    current = state.maps[current]?.parentMapId ?? null;
  }
  return false;
}

export function blockedSegment(path: readonly (string | number)[]): boolean {
  return path.some((segment) => typeof segment === "string" && BLOCKED_SEGMENTS.has(segment));
}

export interface Planned {
  perceiverMapIds: string[];
  actorEntityId?: string;
  type: string;
  payload: unknown;
}

function withSkipped(payload: unknown, skipped: EventDraft["skipped"]): unknown {
  if (skipped.length === 0) {
    return payload;
  }
  if (payload !== null && typeof payload === "object" && !Array.isArray(payload)) {
    return { ...payload, skipped };
  }
  return { value: payload, skipped };
}

function makeEvent(args: {
  seq: number;
  campaignId: string;
  visibility: Visibility;
  source: Source;
  actor: Actor;
  authority: Authority;
  type: string;
  payload: unknown;
  patches: EventDraft["patches"];
  inversePatches: EventDraft["inversePatches"];
  causedBy?: number;
  perceivers: GameEvent["perceivers"];
  eventCmdId: string;
  dice: EventDraft["dice"];
}): GameEvent {
  const event: GameEvent = {
    seq: args.seq,
    campaignId: args.campaignId,
    ts: "",
    source: args.source,
    actor: args.actor,
    authority: args.authority,
    command: {
      cmdId: cmdId(args.eventCmdId),
      type: args.type,
      payload: args.payload,
      visibility: args.visibility,
    },
    patches: args.patches,
    inversePatches: args.inversePatches,
    dice: args.dice,
    perceivers: args.perceivers,
  };
  if (args.causedBy !== undefined) {
    event.causedBy = args.causedBy;
  }
  return event;
}

export function finalize(state: WorldState, session: Session, visibility: Visibility): CommandResult {
  let seq = state.version;
  let cursor = state;
  const events: GameEvent[] = [];
  let rootSeq: number | undefined;
  const gmOnly = visibility === "gm";
  for (const draft of session.drafts) {
    seq += 1;
    cursor = normalizeState({ ...applyPatches(cursor, draft.patches), version: seq });
    const hard = hardInvariants(cursor);
    if (!hard.ok) {
      return hard;
    }
    const causedBy =
      draft.causedBy ??
      (draft === session.drafts[0] ? session.causedBy : undefined) ??
      (rootSeq !== undefined && draft !== session.drafts[0] ? rootSeq : undefined);
    const event = makeEvent({
      seq,
      campaignId: state.campaignId,
      visibility,
      source: draft.source,
      actor: draft.actor,
      authority: draft.authority,
      type: draft.type,
      payload: withSkipped(draft.payload, draft.skipped),
      patches: draft.patches,
      inversePatches: draft.inversePatches,
      causedBy,
      perceivers: perceiversFor(cursor, draft.perceiverMapIds, draft.actorEntityId, gmOnly),
      eventCmdId: draft.eventCmdId,
      dice: draft.dice,
    });
    if (rootSeq === undefined) {
      rootSeq = seq;
    }
    events.push(event);
  }
  if (session.trace !== undefined && tracing(session.trace)) {
    for (const event of events) {
      session.trace.record({
        kind: "event",
        type: event.command.type,
        payload: compactPayload(event.command.payload),
      });
    }
  }
  return { ok: true, events, state: cursor, warnings: session.warnings };
}

export function fromPolicy(decision: ReturnType<typeof policy>): CommandResult | null {
  if (decision === "allow") {
    return null;
  }
  if (decision === "requireOverride") {
    return reject("requiresOverride", "this change needs an override");
  }
  const reason = decision.deny;
  const detail =
    reason === "useEngineAction"
      ? "use an engine action instead of writing this directly"
      : reason === "pinnedByPlayer"
        ? "that path is pinned"
        : reason === "requiresOverride"
          ? "this change needs an override"
          : reason === "notPermitted"
            ? "that actor cannot run this command"
            : reason === "notYourTurn"
              ? "not your turn"
              : reason === "noPendingAction"
                ? "nothing is pending"
                : reason;
  return reject(reason, detail);
}

export function stampRoot(opts: QueueOpts, env: CommandEnvelope, authority: Authority): QueueOpts {
  return {
    ...opts,
    rootSource: env.source,
    rootActor: env.actor,
    rootAuthority: authority,
  };
}

export function finishQueue(
  state: WorldState,
  session: Session,
  halt: QueueHalt,
  visibility: Visibility,
): CommandResult {
  if (!halt.ok) {
    return reject(halt.reason, halt.detail);
  }
  return finalize(state, session, visibility);
}

export function runQueueSession(ctx: CommandRunCtx): Session {
  return new Session(ctx.env.cmdId, ctx.state, false, ctx.trace, ctx.env.causedBy);
}

/** Patch command: one primary event. Override keeps type "override" and the wrapper payload. */
export function runPatches(
  ctx: CommandRunCtx,
  plan: (writer: DraftWriter) => CommandResult | Planned,
  after?: (session: Session) => void,
): CommandResult {
  const session = new Session(ctx.env.cmdId, ctx.state, ctx.asOverride, ctx.trace, ctx.env.causedBy);
  const writer = session.begin();
  const planned = plan(writer);
  if ("ok" in planned) {
    return planned;
  }
  const override = ctx.env.command.kind === "override";
  session.commit(writer, {
    type: override ? "override" : planned.type,
    payload: override ? ctx.env.command : planned.payload,
    eventCmdId: ctx.env.cmdId,
    perceiverMapIds: planned.perceiverMapIds,
    actorEntityId: planned.actorEntityId,
    source: ctx.env.source,
    actor: ctx.env.actor,
    authority: ctx.authority,
  });
  if (!ctx.asOverride && after) {
    after(session);
  }
  return finalize(ctx.state, session, ctx.visibility);
}

export function canonicalSame(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

export { WORLD_MAP_ID, runQueue };
