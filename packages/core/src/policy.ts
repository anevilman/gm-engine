import type { Actor, Command, PolicyDecision, Source, WorldState } from "./types.ts";

/**
 * AI may write these field paths outside an encounter.
 * Paths are compared with a single leading `fields.` stripped.
 */
const AI_FIELD_ALLOW = /^(gold|inventory|rest)(\.|$)/;

const PLAYER_ONLY = new Set<Command["kind"]>([
  "override",
  "pin",
  "unpin",
  "undo",
  "rewind",
  "killEntity",
]);

const NARRATIVE = new Set<Command["kind"]>(["say", "narrate", "createMap", "editMap", "moveMap", "editNotes"]);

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

/**
 * Single gate for player, AI and engine sources.
 * AI rows are enforced even though Phase 1 only sends player commands.
 */
export function policy(state: WorldState, source: Source, _actor: Actor, cmd: Command): PolicyDecision {
  if (PLAYER_ONLY.has(cmd.kind)) {
    if (source !== "player") {
      return { deny: "requiresOverride" };
    }
    return "allow";
  }

  if (cmd.kind === "setField") {
    if (source === "ai" && isPinnedPath(state, cmd.id, cmd.path)) {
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
    if (source === "player") {
      return "requireOverride";
    }
    return "allow";
  }

  if (cmd.kind === "editNotes") {
    if (source === "ai" && state.entities[cmd.id] && isPinnedPath(state, cmd.id, notesPath(cmd.which))) {
      return { deny: "pinnedByPlayer" };
    }
    return "allow";
  }

  if (cmd.kind === "moveEntity") {
    if (source === "ai" && isPinnedPath(state, cmd.id, "location")) {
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

  if (cmd.kind === "spawnEntity") {
    return "allow";
  }

  if (NARRATIVE.has(cmd.kind)) {
    return "allow";
  }

  return { deny: "useEngineAction" };
}
