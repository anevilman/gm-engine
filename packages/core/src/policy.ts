import { getActivityRegistry } from "./registry.ts";
import type { ActivityCost, Actor, Command, PolicyDecision, Source, WorldState } from "./types.ts";

/**
 * One permissions table. `policy()` looks up the command type and runs the
 * named scope checks. It does not branch on command names. An actor
 * `{kind:"engine"}` is a superuser and never consults this table.
 * `overrideApplies` is data on the row. Visibility is a read-side filter and
 * is not a row in this table. `revealedOnly` is registered so callers can
 * apply it on read; no command lists it.
 */
export const SCOPE_NAMES = [
  "ownsTarget",
  "revealedOnly",
  "isOwnTurn",
  "notPinned",
  "ownsDecision",
  "needsPending",
  "needsCancelTarget",
  "gmRequiresOverride",
] as const;

export type ScopeName = (typeof SCOPE_NAMES)[number];

export type PermissionActor = "gm" | "player" | "ai";

export interface PermissionRow {
  readonly actors: readonly PermissionActor[];
  readonly scopes: readonly ScopeName[];
  /** False when wrapping this command in `override` is rejected. */
  readonly overrideApplies: boolean;
}

const GM_ONLY: readonly PermissionActor[] = ["gm"];

export const PERMISSIONS = {
  say: { actors: ["gm", "player"], scopes: ["ownsTarget"], overrideApplies: false },
  narrate: { actors: GM_ONLY, scopes: [], overrideApplies: false },
  roll: { actors: ["gm", "player"], scopes: [], overrideApplies: false },
  rollCheck: { actors: ["gm", "player"], scopes: ["ownsTarget"], overrideApplies: false },
  createMap: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  editMap: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  moveMap: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  setWorldMap: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  spawnEntity: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  removeEntity: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  moveEntity: { actors: GM_ONLY, scopes: ["notPinned"], overrideApplies: true },
  editNotes: { actors: GM_ONLY, scopes: ["notPinned"], overrideApplies: true },
  setField: { actors: GM_ONLY, scopes: ["gmRequiresOverride", "notPinned"], overrideApplies: true },
  killEntity: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  addEffect: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  removeEffect: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  startActivity: { actors: ["gm", "player"], scopes: ["ownsTarget", "isOwnTurn"], overrideApplies: false },
  damage: { actors: GM_ONLY, scopes: [], overrideApplies: false },
  heal: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  resolveDecision: { actors: ["gm", "player"], scopes: ["needsPending", "ownsDecision"], overrideApplies: false },
  cancelAction: { actors: GM_ONLY, scopes: ["needsCancelTarget"], overrideApplies: false },
  override: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  pin: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  unpin: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  reveal: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  runGenerator: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  createWorld: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  linkWorld: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  addLink: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  flagLink: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  detailItem: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  fillDetails: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  addFeature: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  editFeature: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  removeFeature: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  pinFeature: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  rerollHost: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  undo: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  rewind: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  startEncounter: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  endEncounter: { actors: GM_ONLY, scopes: [], overrideApplies: true },
  propose: { actors: ["ai"], scopes: [], overrideApplies: true },
  assistantNote: { actors: ["ai"], scopes: [], overrideApplies: true },
} as const satisfies Record<Command["kind"], PermissionRow>;

export type ScopeCheck = (state: WorldState, actor: Actor, cmd: Command) => PolicyDecision;

function normFieldPath(path: string): string {
  return path.startsWith("fields.") ? path.slice("fields.".length) : path;
}

export function pathsConflict(pin: string, path: string): boolean {
  const a = normFieldPath(pin);
  const b = normFieldPath(path);
  return a === b || b.startsWith(`${a}.`) || a.startsWith(`${b}.`);
}

export function entityPins(state: WorldState, id: string): string[] {
  return state.entities[id]?.pins ?? [];
}

export function isPinnedPath(state: WorldState, id: string, path: string): boolean {
  return entityPins(state, id).some((pin) => pathsConflict(pin, path));
}

/** Whether override may wrap this command. The value comes from the row. */
export function overrideApplies(kind: Command["kind"]): boolean {
  return PERMISSIONS[kind].overrideApplies;
}

function recordOf(cmd: Command): Record<string, unknown> {
  return cmd as unknown as Record<string, unknown>;
}

/** Entity the command acts for, when the payload carries one. */
function subjectOf(cmd: Command): string | undefined {
  const record = recordOf(cmd);
  if (typeof record["speaker"] === "string") {
    return record["speaker"];
  }
  if (typeof record["entity"] === "string") {
    return record["entity"];
  }
  if (typeof record["actor"] === "string") {
    return record["actor"];
  }
  return undefined;
}

function pinTarget(cmd: Command): { id: string; path: string } | null {
  const record = recordOf(cmd);
  const id = typeof record["id"] === "string" ? record["id"] : undefined;
  if (!id) {
    return null;
  }
  if (typeof record["path"] === "string") {
    return { id, path: record["path"] };
  }
  if (record["which"] === "public" || record["which"] === "gm" || record["which"] === "persona") {
    const which = record["which"];
    return { id, path: which === "persona" ? "persona" : `notes.${which}` };
  }
  if (record["to"] !== null && typeof record["to"] === "object") {
    return { id, path: "location" };
  }
  return null;
}

function visibilityOf(state: WorldState, id: string): "all" | "gm" | undefined {
  return state.entities[id]?.visibility ?? state.maps[id]?.visibility;
}

const ownsTarget: ScopeCheck = (_state, actor, cmd) => {
  if (actor.kind !== "player") {
    return "allow";
  }
  const subject = subjectOf(cmd);
  if (subject === undefined || subject === actor.pcId) {
    return "allow";
  }
  return { deny: "notPermitted" };
};

const revealedOnly: ScopeCheck = (state, actor, cmd) => {
  if (actor.kind !== "player") {
    return "allow";
  }
  const subject = subjectOf(cmd);
  if (subject === undefined) {
    return "allow";
  }
  if (visibilityOf(state, subject) === "gm") {
    return { deny: "notPermitted" };
  }
  return "allow";
};

const isOwnTurn: ScopeCheck = (state, actor, cmd) => {
  if (actor.kind !== "player") {
    return "allow";
  }
  const record = recordOf(cmd);
  const who = typeof record["actor"] === "string" ? record["actor"] : undefined;
  const activity = typeof record["activity"] === "string" ? record["activity"] : undefined;
  if (!who || !activity) {
    return "allow";
  }
  const encounter = state.encounter;
  if (!encounter || !encounter.order.includes(who) || encounter.order[encounter.turnIndex] === who) {
    return "allow";
  }
  const def = getActivityRegistry<{ kind: string; cost?: ActivityCost; turnBound?: boolean }>().get(activity);
  const cost = def?.cost;
  const free = !cost || "free" in cost;
  const reaction = cost !== undefined && "reaction" in cost;
  if (def?.turnBound === true || (!reaction && !free)) {
    return { deny: "notYourTurn" };
  }
  return "allow";
};

const notPinned: ScopeCheck = (state, _actor, cmd) => {
  const target = pinTarget(cmd);
  if (!target || !state.entities[target.id]) {
    return "allow";
  }
  if (isPinnedPath(state, target.id, target.path)) {
    return { deny: "pinnedByPlayer" };
  }
  return "allow";
};

const ownsDecision: ScopeCheck = (state, actor, _cmd) => {
  if (actor.kind !== "player") {
    return "allow";
  }
  const decider = state.pending?.paused?.decision.decider;
  if (decider?.kind === "controller" && decider.entity === actor.pcId) {
    return "allow";
  }
  return { deny: "notPermitted" };
};

const needsPending: ScopeCheck = (state, _actor, cmd) => {
  if (!("answer" in cmd)) {
    return "allow";
  }
  if (!state.pending?.paused) {
    return { deny: "noPendingAction" };
  }
  return "allow";
};

const needsCancelTarget: ScopeCheck = (state, _actor, _cmd) => {
  const hasActivity = Object.values(state.entities).some((entity) => entity.kind === "activity");
  if (state.pending === null && !hasActivity) {
    return { deny: "noPendingAction" };
  }
  return "allow";
};

const gmRequiresOverride: ScopeCheck = (_state, actor, _cmd) => {
  if (actor.kind === "gm") {
    return "requireOverride";
  }
  return "allow";
};

export const SCOPE_CHECKS: Record<ScopeName, ScopeCheck> = {
  ownsTarget,
  revealedOnly,
  isOwnTurn,
  notPinned,
  ownsDecision,
  needsPending,
  needsCancelTarget,
  gmRequiresOverride,
};

/**
 * Single gate. Allowed actor kinds and named scope checks come from `PERMISSIONS`.
 * `{kind:"engine"}` is allowed without a table lookup or scope checks.
 * A missing row denies. Scope checks run only after the actor kind is allowed.
 */
export function policy(state: WorldState, _source: Source, actor: Actor, cmd: Command): PolicyDecision {
  if (actor.kind === "engine") {
    return "allow";
  }
  const row = PERMISSIONS[cmd.kind];
  if (!row || !(row.actors as readonly string[]).includes(actor.kind)) {
    return { deny: "notPermitted" };
  }
  for (const name of row.scopes) {
    const decision = SCOPE_CHECKS[name](state, actor, cmd);
    if (decision !== "allow") {
      return decision;
    }
  }
  return "allow";
}
