import type { Actor, Command, PolicyDecision, Source, WorldState } from "./types.ts";

/**
 * AI may write these field paths outside an encounter.
 * Paths are compared with a single leading `fields.` stripped.
 */
const AI_FIELD_ALLOW = /^(gold|inventory|rest)(\.|$)/;

const PLAYER_ONLY = new Set<Command["kind"]>([
  "pin",
  "unpin",
  "undo",
  "rewind",
  "killEntity",
  "cancelAction",
  "reveal",
]);

const ENGINE_ACTIONS = new Set<Command["kind"]>(["startActivity", "damage", "heal"]);

const SENSELESS_OVERRIDE = new Set<Command["kind"]>(["say", "narrate", "roll", "rollCheck"]);

const NARRATIVE = new Set<Command["kind"]>(["say", "narrate", "createMap", "editMap", "moveMap", "setWorldMap", "editNotes"]);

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

function notesPath(which: "public" | "gm" | "persona"): string {
  return which === "persona" ? "persona" : `notes.${which}`;
}

function inEncounter(state: WorldState): boolean {
  return state.encounter !== null;
}

function isParticipant(state: WorldState, id: string): boolean {
  return state.encounter?.order.includes(id) ?? false;
}

export function isPlayerOnly(kind: Command["kind"]): boolean {
  return PLAYER_ONLY.has(kind);
}

export function isSenselessOverride(kind: Command["kind"]): boolean {
  return SENSELESS_OVERRIDE.has(kind);
}

/**
 * Single gate for player, AI and engine sources.
 * AI rows are enforced even though Phase 1 only sends player commands.
 *
 * For the inner command of an `override`, execute skips `requireOverride`,
 * `pinnedByPlayer` and `useEngineAction`. Callers that need that behaviour
 * must not send the inner command through this function as-is.
 */
function hasActivity(state: WorldState): boolean {
  return Object.values(state.entities).some((entity) => entity.kind === "activity");
}

function aiOwnsDecider(state: WorldState, _cmd: Extract<Command, { kind: "resolveDecision" }>): boolean {
  const decider = state.pending?.paused?.decision.decider;
  if (!decider) {
    return false;
  }
  if (decider.kind === "gm") {
    return true;
  }
  const entity = state.entities[decider.entity];
  return entity?.controller.kind === "gm";
}

export function policy(state: WorldState, source: Source, _actor: Actor, cmd: Command): PolicyDecision {
  if (cmd.kind === "resolveDecision" && !state.pending?.paused) {
    return { deny: "noPendingAction" };
  }
  if (cmd.kind === "cancelAction" && state.pending === null && !hasActivity(state)) {
    return { deny: "noPendingAction" };
  }

  if (cmd.kind === "override") {
    if (source === "engine") {
      return { deny: "requiresOverride" };
    }
    if (source === "ai") {
      if (cmd.pin === true) {
        return { deny: "requiresOverride" };
      }
      if (PLAYER_ONLY.has(cmd.inner.kind)) {
        return { deny: "requiresOverride" };
      }
    }
    return "allow";
  }

  if (PLAYER_ONLY.has(cmd.kind)) {
    if (source !== "player") {
      return { deny: "requiresOverride" };
    }
    return "allow";
  }

  if (cmd.kind === "setField") {
    if (source === "player") {
      return "requireOverride";
    }
    if (isPinnedPath(state, cmd.id, cmd.path)) {
      return { deny: "pinnedByPlayer" };
    }
    if (source === "ai") {
      if (inEncounter(state)) {
        return { deny: "useEngineAction" };
      }
      if (!AI_FIELD_ALLOW.test(normFieldPath(cmd.path))) {
        return { deny: "useEngineAction" };
      }
      return "allow";
    }
    return "allow";
  }

  if (cmd.kind === "editNotes") {
    if (state.entities[cmd.id] && isPinnedPath(state, cmd.id, notesPath(cmd.which))) {
      return { deny: "pinnedByPlayer" };
    }
    return "allow";
  }

  if (cmd.kind === "moveEntity") {
    if (isPinnedPath(state, cmd.id, "location")) {
      return { deny: "pinnedByPlayer" };
    }
    if (source === "ai" && inEncounter(state) && isParticipant(state, cmd.id)) {
      return { deny: "useEngineAction" };
    }
    return "allow";
  }

  if (cmd.kind === "removeEntity") {
    if (source === "ai" && inEncounter(state) && isParticipant(state, cmd.id)) {
      return { deny: "useEngineAction" };
    }
    return "allow";
  }

  if (cmd.kind === "addEffect" || cmd.kind === "removeEffect") {
    if (source === "ai" && inEncounter(state)) {
      return { deny: "useEngineAction" };
    }
    return "allow";
  }

  if (cmd.kind === "resolveDecision") {
    if (source === "player") {
      return "allow";
    }
    if (source === "ai" && aiOwnsDecider(state, cmd)) {
      return "allow";
    }
    return { deny: "useEngineAction" };
  }

  if (ENGINE_ACTIONS.has(cmd.kind)) {
    if (source === "player") {
      return "allow";
    }
    if (source === "ai") {
      if (inEncounter(state)) {
        return { deny: "useEngineAction" };
      }
      return "allow";
    }
    return { deny: "useEngineAction" };
  }

  if (cmd.kind === "roll" || cmd.kind === "rollCheck") {
    return "allow";
  }

  if (cmd.kind === "spawnEntity") {
    return "allow";
  }

  if (cmd.kind === "startEncounter" || cmd.kind === "endEncounter") {
    if (source === "engine") {
      return { deny: "useEngineAction" };
    }
    return "allow";
  }

  if (NARRATIVE.has(cmd.kind)) {
    return "allow";
  }

  return { deny: "useEngineAction" };
}
