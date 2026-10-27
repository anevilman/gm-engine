import { canonicalJson, normalizeState } from "./canonical.ts";
import { parseEnvelope } from "./commands/schemas.ts";
import { hardInvariants, nextSoftFix } from "./invariants.ts";
import { perceiversFor, resolveMapId, validateLocation } from "./location.ts";
import { policy } from "./policy.ts";
import { applyPatches, recordDelete, recordSet } from "./patch.ts";
import { emptyNotes, isCreatureKind, materializeFreeform, validateEntity, validateMapNode } from "./state.ts";
import {
  WORLD_MAP_ID,
  type Actor,
  type Authority,
  type Command,
  type CommandEnvelope,
  type CommandResult,
  type Entity,
  type GameEvent,
  type Patch,
  type RejectReason,
  type Source,
  type WorldState,
  cmdId,
  mapId,
} from "./types.ts";

const BLOCKED_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const STAT_NOTE = /\d+\s*(hp|ac|dc)\b/gi;
const EDITABLE_MAP_KEYS = new Set(["name", "kind", "grid", "notes"]);

interface Plan {
  patches: Patch[];
  inversePatches: Patch[];
  warnings: string[];
  perceiverMapIds: string[];
  actorEntityId?: string;
}

function reject(reason: RejectReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

function notesLint(text: string): string[] {
  const matches = text.match(STAT_NOTE);
  if (!matches) {
    return [];
  }
  return matches.map((match) => `notes contain a stat-like number: "${match}"`);
}

function authorityFor(source: Source, asOverride: boolean): Authority {
  if (asOverride) {
    return "override";
  }
  if (source === "player") {
    return "player";
  }
  if (source === "ai") {
    return "ai";
  }
  return "engine";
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

class Planner {
  patches: Patch[] = [];
  inversePatches: Patch[] = [];
  warnings: string[] = [];
  working: WorldState;

  constructor(state: WorldState) {
    this.working = state;
  }

  set(path: (string | number)[], value: unknown): void {
    const recorded = recordSet(this.working, path, value);
    this.patches.push(recorded.patch);
    this.inversePatches.push(recorded.inverse);
    this.working = applyPatches(this.working, [recorded.patch]);
  }

  del(path: (string | number)[]): boolean {
    const recorded = recordDelete(this.working, path);
    if (!recorded) {
      return false;
    }
    this.patches.push(recorded.patch);
    this.inversePatches.push(recorded.inverse);
    this.working = applyPatches(this.working, [recorded.patch]);
    return true;
  }

  finish(perceiverMapIds: readonly (string | null | undefined)[], actorEntityId?: string): Plan {
    const plan: Plan = {
      patches: this.patches,
      inversePatches: this.inversePatches,
      warnings: this.warnings,
      perceiverMapIds: unique(perceiverMapIds),
    };
    if (actorEntityId !== undefined) {
      plan.actorEntityId = actorEntityId;
    }
    return plan;
  }
}

function splitPath(path: string): string[] | null {
  const parts = path.split(".");
  if (parts.length === 0 || parts.some((part) => part.length === 0 || BLOCKED_SEGMENTS.has(part))) {
    return null;
  }
  return parts;
}

function controllerFor(actor: Actor): Entity["controller"] {
  if (actor.kind === "player") {
    return { kind: "player", playerId: actor.playerId };
  }
  return { kind: "gm" };
}

function planCommand(state: WorldState, command: Command, env: CommandEnvelope): Plan | CommandResult {
  const planner = new Planner(state);

  switch (command.kind) {
    case "say": {
      if (command.speaker !== "gm" && !state.entities[command.speaker]) {
        return reject("unknownRef", `unknown speaker ${command.speaker}`);
      }
      const map = command.speaker === "gm" ? WORLD_MAP_ID : resolveMapId(state, command.speaker) ?? WORLD_MAP_ID;
      const actor = command.speaker === "gm" ? undefined : command.speaker;
      return planner.finish([map], actor);
    }
    case "narrate":
      return planner.finish([WORLD_MAP_ID]);
    case "createMap": {
      if (!state.maps[command.parentId]) {
        return reject("unknownRef", `unknown parent map ${command.parentId}`);
      }
      const id = mapId(`map_${env.cmdId}`);
      if (state.maps[id]) {
        return reject("invariant", `map ${id} already exists`);
      }
      const node = {
        id,
        parentId: mapId(command.parentId),
        name: command.name,
        kind: command.mapKind,
        notes: emptyNotes(),
        ...(command.grid ? { grid: command.grid } : {}),
      };
      const checked = validateMapNode(node);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      planner.set(["maps", id], checked.map);
      return planner.finish([command.parentId]);
    }
    case "editMap": {
      const map = state.maps[command.mapId];
      if (!map) {
        return reject("unknownRef", `unknown map ${command.mapId}`);
      }
      for (const patch of command.patch) {
        const head = patch.path[0];
        if (typeof head !== "string" || !EDITABLE_MAP_KEYS.has(head)) {
          return reject("schema", `cannot edit map path ${patch.path.join(".")}`);
        }
        if (patch.path.some((segment) => typeof segment === "string" && BLOCKED_SEGMENTS.has(segment))) {
          return reject("schema", "blocked patch path");
        }
        const full = ["maps", command.mapId, ...patch.path];
        if (patch.op === "delete") {
          planner.del(full);
        } else {
          planner.set(full, patch.value);
        }
      }
      const updated = planner.working.maps[command.mapId];
      const checked = validateMapNode(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      if (canonicalJson(checked.map) !== canonicalJson(updated)) {
        planner.set(["maps", command.mapId], checked.map);
      }
      return planner.finish([command.mapId]);
    }
    case "moveMap": {
      if (command.mapId === WORLD_MAP_ID) {
        return reject("invariant", "cannot reparent the world root");
      }
      const map = state.maps[command.mapId];
      if (!map) {
        return reject("unknownRef", `unknown map ${command.mapId}`);
      }
      if (!state.maps[command.newParent]) {
        return reject("unknownRef", `unknown parent map ${command.newParent}`);
      }
      if (command.newParent === command.mapId || isDescendant(state, command.mapId, command.newParent)) {
        return reject("mapCycle", `moving ${command.mapId} under ${command.newParent} would cycle`);
      }
      planner.set(["maps", command.mapId, "parentId"], command.newParent);
      return planner.finish([command.mapId, command.newParent]);
    }
    case "spawnEntity": {
      if (!("freeform" in command.from)) {
        return reject("invariant", "template spawn is milestone M3");
      }
      const id = `ent_${env.cmdId}`;
      if (state.entities[id]) {
        return reject("invariant", `entity ${id} already exists`);
      }
      const where = validateLocation(state, command.at, id);
      if (where) {
        return reject(where.reason, where.detail);
      }
      const built = materializeFreeform(
        command.from.freeform,
        id,
        command.at,
        controllerFor(env.actor),
        command.name,
      );
      if (!built.ok) {
        return reject("schema", built.detail);
      }
      planner.set(["entities", id], built.entity);
      const map = resolveMapId(planner.working, id);
      return planner.finish([map], id);
    }
    case "removeEntity": {
      const entity = state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      for (const other of Object.values(state.entities)) {
        if (other.location.kind === "carried" && other.location.by === command.id) {
          return reject("invariant", `entity ${command.id} is still carrying ${other.id}`);
        }
      }
      const map = resolveMapId(state, command.id);
      planner.del(["entities", command.id]);
      return planner.finish([map]);
    }
    case "moveEntity": {
      const entity = state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      const where = validateLocation(state, command.to, command.id);
      if (where) {
        return reject(where.reason, where.detail);
      }
      const origin = resolveMapId(state, command.id);
      planner.set(["entities", command.id, "location"], command.to);
      if (planner.working.entities[command.id] && wouldCycle(planner.working, command.id)) {
        return reject("invariant", `moving ${command.id} would create a carry cycle`);
      }
      const dest = resolveMapId(planner.working, command.id);
      return planner.finish([origin, dest], command.id);
    }
    case "editNotes": {
      const entity = state.entities[command.id];
      const map = state.maps[command.id];
      if (!entity && !map) {
        return reject("unknownRef", `unknown id ${command.id}`);
      }
      if (command.which === "persona") {
        if (!entity || !isCreatureKind(entity.kind)) {
          return reject("invariant", "persona notes belong on a pc, npc, or creature");
        }
        planner.set(["entities", command.id, "persona"], command.text);
      } else if (entity) {
        planner.set(["entities", command.id, "notes", command.which], command.text);
      } else {
        planner.set(["maps", command.id, "notes", command.which], command.text);
      }
      planner.warnings.push(...notesLint(command.text));
      const mapId = entity ? resolveMapId(planner.working, command.id) : command.id;
      return planner.finish([mapId], entity ? command.id : undefined);
    }
    case "setField": {
      const entity = state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      const parts = splitPath(command.path);
      if (!parts) {
        return reject("schema", `invalid field path ${command.path}`);
      }
      planner.set(["entities", command.id, ...parts], command.value);
      const updated = planner.working.entities[command.id];
      const checked = validateEntity(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      return planner.finish([resolveMapId(planner.working, command.id)], command.id);
    }
    case "killEntity": {
      const entity = state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      if (entity.kind === "item" || entity.kind === "feature") {
        return reject("invariant", `cannot kill ${entity.kind} ${command.id}`);
      }
      if (!entity.fields.conditions.some((condition) => condition.slug === "dead")) {
        planner.set(
          ["entities", command.id, "fields", "conditions"],
          [...entity.fields.conditions, { slug: "dead" }],
        );
      }
      return planner.finish([resolveMapId(planner.working, command.id)], command.id);
    }
    case "pin":
    case "unpin": {
      const entity = state.entities[command.id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      if (!splitPath(command.path)) {
        return reject("schema", `invalid pin path ${command.path}`);
      }
      const next =
        command.kind === "pin"
          ? entity.pins.includes(command.path)
            ? entity.pins
            : [...entity.pins, command.path]
          : entity.pins.filter((pin) => pin !== command.path);
      if (next.join("\0") !== entity.pins.join("\0")) {
        planner.set(["entities", command.id, "pins"], next);
      }
      return planner.finish([resolveMapId(state, command.id)], command.id);
    }
    case "override":
    case "undo":
    case "rewind":
      return reject("invariant", `${command.kind} is not planned as a patch`);
    default:
      return reject("schema", "unsupported command");
  }
}

function wouldCycle(state: WorldState, startId: string): boolean {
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

function isDescendant(state: WorldState, ancestorId: string, nodeId: string): boolean {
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
    current = state.maps[current]?.parentId ?? null;
  }
  return false;
}

function pinPathFor(command: Command): string | null {
  if (command.kind === "setField") {
    return command.path;
  }
  if (command.kind === "editNotes") {
    return command.which === "persona" ? "persona" : `notes.${command.which}`;
  }
  return null;
}

function makeEvent(args: {
  seq: number;
  campaignId: string;
  env: CommandEnvelope;
  source: Source;
  actor: Actor;
  authority: Authority;
  type: string;
  payload: unknown;
  patches: Patch[];
  inversePatches: Patch[];
  causedBy?: number;
  perceivers: GameEvent["perceivers"];
  eventCmdId: string;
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
      visibility: args.env.visibility,
    },
    patches: args.patches,
    inversePatches: args.inversePatches,
    dice: null,
    perceivers: args.perceivers,
  };
  if (args.causedBy !== undefined) {
    event.causedBy = args.causedBy;
  }
  return event;
}

function finalize(
  state: WorldState,
  env: CommandEnvelope,
  plan: Plan,
  authority: Authority,
  commandType: string,
  commandPayload: unknown,
): CommandResult {
  let seq = state.version + 1;
  let cursor = normalizeState({ ...applyPatches(state, plan.patches), version: seq });
  const hard = hardInvariants(cursor);
  if (!hard.ok) {
    return hard;
  }
  const gmOnly = env.visibility === "gm";
  const events: GameEvent[] = [];
  const primary = makeEvent({
    seq,
    campaignId: state.campaignId,
    env,
    source: env.source,
    actor: env.actor,
    authority,
    type: commandType,
    payload: commandPayload,
    patches: plan.patches,
    inversePatches: plan.inversePatches,
    perceivers: perceiversFor(cursor, plan.perceiverMapIds, plan.actorEntityId, gmOnly),
    eventCmdId: env.cmdId,
  });
  events.push(primary);

  for (let guard = 0; guard < 8; guard += 1) {
    const fix = nextSoftFix(cursor);
    if (!fix) {
      break;
    }
    seq += 1;
    cursor = normalizeState({ ...applyPatches(cursor, fix.patches), version: seq });
    const again = hardInvariants(cursor);
    if (!again.ok) {
      return again;
    }
    const derived = makeEvent({
      seq,
      campaignId: state.campaignId,
      env,
      source: "engine",
      actor: { kind: "engine" },
      authority: "engine",
      type: fix.type,
      payload: fix.payload,
      patches: fix.patches,
      inversePatches: fix.inversePatches,
      causedBy: primary.seq,
      perceivers: perceiversFor(cursor, plan.perceiverMapIds, plan.actorEntityId, gmOnly),
      eventCmdId: `${env.cmdId}:d${guard + 1}`,
    });
    events.push(derived);
  }

  if (nextSoftFix(cursor)) {
    return reject("invariant", "invariant fixes did not stabilize");
  }
  return { ok: true, events, state: cursor, warnings: plan.warnings };
}

function fromPolicy(decision: ReturnType<typeof policy>): CommandResult | null {
  if (decision === "allow") {
    return null;
  }
  if (decision === "requireOverride") {
    return reject("requiresOverride", "this change needs a player override");
  }
  const reason = decision.deny;
  const detail =
    reason === "useEngineAction"
      ? "use an engine action instead of writing this directly"
      : reason === "pinnedByPlayer"
        ? "that path is pinned by a player"
        : reason === "requiresOverride"
          ? "only a player can do that"
          : reason;
  return reject(reason, detail);
}

/**
 * Policy, then the handler, then invariants.
 * `undo` / `rewind` return a directive; they do not append events.
 */
export function execute(state: WorldState, input: CommandEnvelope | unknown): CommandResult {
  const parsed = parseEnvelope(input);
  if (!parsed.ok) {
    return reject("schema", parsed.detail);
  }
  const env = parsed.envelope;
  if (env.expectedVersion !== undefined && env.expectedVersion !== state.version) {
    return reject(
      "staleVersion",
      `expected version ${env.expectedVersion} but state is ${state.version}`,
    );
  }
  const decision = policy(state, env.source, env.actor, env.command);
  const denied = fromPolicy(decision);
  if (denied) {
    return denied;
  }
  if (env.command.kind === "undo") {
    return { ok: true, events: [], state, warnings: [], directive: { type: "undo" } };
  }
  if (env.command.kind === "rewind") {
    return {
      ok: true,
      events: [],
      state,
      warnings: [],
      directive: { type: "rewind", toSeq: env.command.toSeq },
    };
  }
  if (env.command.kind === "override") {
    const inner = env.command.inner;
    if (inner.kind === "override" || inner.kind === "undo" || inner.kind === "rewind") {
      return reject("invariant", `cannot override ${inner.kind}`);
    }
    const innerDecision = policy(state, env.source, env.actor, inner);
    if (typeof innerDecision === "object" && "deny" in innerDecision) {
      return fromPolicy(innerDecision) ?? reject(innerDecision.deny, innerDecision.deny);
    }
    const planned = planCommand(state, inner, env);
    if ("ok" in planned) {
      return planned;
    }
    if (env.command.pin) {
      const path = pinPathFor(inner);
      const id = "id" in inner ? inner.id : undefined;
      if (!path || id === undefined) {
        return reject("invariant", "pin on override requires a field path");
      }
      const after = applyPatches(state, planned.patches);
      const entity = after.entities[id];
      if (!entity) {
        return reject("invariant", "pin target is not an entity");
      }
      if (!entity.pins.includes(path)) {
        const recorded = recordSet(after, ["entities", id, "pins"], [...entity.pins, path]);
        planned.patches.push(recorded.patch);
        planned.inversePatches.push(recorded.inverse);
      }
    }
    return finalize(state, env, planned, "override", "override", env.command);
  }

  const planned = planCommand(state, env.command, env);
  if ("ok" in planned) {
    return planned;
  }
  return finalize(state, env, planned, authorityFor(env.source, false), env.command.kind, env.command);
}

