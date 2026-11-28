import { getActivityRegistry } from "./registry.ts";
import type { ActivityCost, Actor, Command, PolicyDecision, Source, WorldState } from "./types.ts";

/**
 * One permissions table. `policy()` looks up the command type and runs the
 * named scope checks. It does not branch on command names. Visibility is a
 * read-side filter and is not a row in this table. `revealedOnly` is registered
 * so callers can apply it on read; no command lists it.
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

export type PermissionActor = "gm" | "player" | "ai" | "engine";

export interface PermissionRow {
  readonly actors: readonly PermissionActor[];
  readonly scopes: readonly ScopeName[];
}

const GM_ENGINE: readonly PermissionActor[] = ["gm", "engine"];
const GM_ONLY: readonly PermissionActor[] = ["gm"];

export const PERMISSIONS = {
  say: { actors: ["gm", "player", "engine"], scopes: ["ownsTarget"] },
  narrate: { actors: GM_ENGINE, scopes: [] },
  roll: { actors: ["gm", "player", "engine"], scopes: [] },
  rollCheck: { actors: ["gm", "player", "engine"], scopes: ["ownsTarget"] },
  createMap: { actors: GM_ENGINE, scopes: [] },
  editMap: { actors: GM_ENGINE, scopes: [] },
  moveMap: { actors: GM_ENGINE, scopes: [] },
  setWorldMap: { actors: GM_ENGINE, scopes: [] },
  spawnEntity: { actors: GM_ENGINE, scopes: [] },
  removeEntity: { actors: GM_ENGINE, scopes: [] },
  moveEntity: { actors: GM_ENGINE, scopes: ["notPinned"] },
  editNotes: { actors: GM_ENGINE, scopes: ["notPinned"] },
  setField: { actors: GM_ENGINE, scopes: ["gmRequiresOverride", "notPinned"] },
  killEntity: { actors: GM_ONLY, scopes: [] },
  addEffect: { actors: GM_ENGINE, scopes: [] },
  removeEffect: { actors: GM_ENGINE, scopes: [] },
  startActivity: { actors: ["gm", "player"], scopes: ["ownsTarget", "isOwnTurn"] },
  damage: { actors: GM_ONLY, scopes: [] },
  heal: { actors: GM_ONLY, scopes: [] },
  resolveDecision: { actors: ["gm", "player"], scopes: ["needsPending", "ownsDecision"] },
  cancelAction: { actors: GM_ONLY, scopes: ["needsCancelTarget"] },
  override: { actors: GM_ONLY, scopes: [] },
  pin: { actors: GM_ONLY, scopes: [] },
  unpin: { actors: GM_ONLY, scopes: [] },
  reveal: { actors: GM_ONLY, scopes: [] },
  undo: { actors: GM_ONLY, scopes: [] },
  rewind: { actors: GM_ONLY, scopes: [] },
  startEncounter: { actors: GM_ONLY, scopes: [] },
  endEncounter: { actors: GM_ONLY, scopes: [] },
  propose: { actors: ["ai"], scopes: [] },
  assistantNote: { actors: ["ai"], scopes: [] },
} as const satisfies Record<Command["kind"], PermissionRow>;

export type ScopeCheck = (state: WorldState, actor: Actor, cmd: Command) => PolicyDecision;

const SENSELESS_OVERRIDE = new Set<Command["kind"]>(["say", "narrate", "roll", "rollCheck"]);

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

export function isSenselessOverride(kind: Command["kind"]): boolean {
  return SENSELESS_OVERRIDE.has(kind);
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
 * A missing row denies. Scope checks run only after the actor kind is allowed.
 */
export function policy(state: WorldState, _source: Source, actor: Actor, cmd: Command): PolicyDecision {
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
