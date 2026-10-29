import { canonicalJson, normalizeState } from "./canonical.ts";
import { parseEnvelope } from "./commands/schemas.ts";
import { DraftWriter, Session, type EventDraft } from "./draft.ts";
import { hardInvariants } from "./invariants.ts";
import { hasEffect, isCreature, perceiversFor, resolveMapId, validateLocation } from "./location.ts";
import { applyPatches, recordSet } from "./patch.ts";
import { isPlayerOnly, isSenselessOverride, policy } from "./policy.ts";
import { degreeOf } from "./rules/check.ts";
import { instantiateCondition } from "./rules/conditions.ts";
import { afterDamage, afterDyingChanged, removeFromInitiative } from "./rules/consequences.ts";
import { applyDamage as writeDamage, type DamageOpts } from "./rules/damage.ts";
import { parseFormula, rollTerms } from "./rules/dice.ts";
import { effective } from "./rules/effective.ts";
import { applyAddEffect, creatureActions } from "./rules/effects.ts";
import { int } from "./rules/rng.ts";
import { cloneSteps, damageSteps, raiseShieldSteps, spellSteps } from "./rules/test-content.ts";
import { collectTurnWork, hydrateAtoms, runQueue, turnTimingSteps, validateAtom, type QueueOpts } from "./rules/steps.ts";
import { resolveParams } from "./rules/placeholders.ts";
import { emptyNotes, isCreatureKind, materializeFreeform, validateEntity, validateMapNode } from "./state.ts";
import {
  WORLD_MAP_ID,
  type Actor,
  type AddEffectSpec,
  type Authority,
  type Command,
  type CommandEnvelope,
  type CommandResult,
  type CreatureEntity,
  type EffectInstance,
  type Entity,
  type GameEvent,
  type Modifier,
  type PendingAction,
  type RejectReason,
  type RollRecord,
  type Selector,
  type Source,
  type Step,
  type StepAtom,
  type Visibility,
  type WorldState,
  cmdId,
  mapId,
} from "./types.ts";

const BLOCKED_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const STAT_NOTE = /\d+\s*(hp|ac|dc)\b/gi;
const EDITABLE_MAP_KEYS = new Set(["name", "kind", "grid", "notes"]);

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

const NOT_OVERRIDABLE = new Set<Command["kind"]>([
  "castSpell",
  "raiseShield",
  "damage",
  "startTurn",
  "endTurn",
  "resolveDecision",
  "cancelAction",
]);

const ENGINE_QUEUE = new Set<Command["kind"]>([
  "castSpell",
  "raiseShield",
  "damage",
  "startTurn",
  "endTurn",
  "resolveDecision",
  "cancelAction",
  "addEffect",
  "removeEffect",
]);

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

function creatureOf(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

function selectorForStat(stat: string): Selector {
  if (stat === "ac" || stat === "perception" || stat === "fortitude" || stat === "reflex" || stat === "will" || stat === "speed") {
    return stat;
  }
  if (stat.startsWith("skill:")) {
    return stat as Selector;
  }
  if (stat.startsWith("attack:")) {
    return "attack-roll";
  }
  if (stat.startsWith("dc:")) {
    return selectorForStat(stat.slice(3));
  }
  return "all-checks";
}

function planCommand(
  writer: DraftWriter,
  state: WorldState,
  command: Command,
  env: CommandEnvelope,
): CommandResult | { perceiverMapIds: string[]; actorEntityId?: string; type: string; payload: unknown } {
  switch (command.kind) {
    case "say": {
      if (command.speaker !== "gm" && !state.entities[command.speaker]) {
        return reject("unknownRef", `unknown speaker ${command.speaker}`);
      }
      const map = command.speaker === "gm" ? WORLD_MAP_ID : resolveMapId(state, command.speaker) ?? WORLD_MAP_ID;
      const actor = command.speaker === "gm" ? undefined : command.speaker;
      return { perceiverMapIds: unique([map]), actorEntityId: actor, type: "say", payload: command };
    }
    case "narrate":
      return { perceiverMapIds: [WORLD_MAP_ID], type: "narrate", payload: command };
    case "roll": {
      const parsed = parseFormula(command.formula);
      if (!parsed.ok) {
        return reject("schema", parsed.detail);
      }
      const rolled = rollTerms(writer.working.rng, parsed, command.label !== undefined ? { label: command.label } : {});
      if (parsed.terms.some((term) => term.kind === "dice")) {
        writer.set(["rng"], rolled.rng);
      }
      writer.setDice([rolled.record]);
      return {
        perceiverMapIds: [WORLD_MAP_ID],
        type: "roll",
        payload: { kind: "rolled", roll: rolled.record },
      };
    }
    case "rollCheck": {
      const entity = creatureOf(state, command.entity);
      if (!state.entities[command.entity]) {
        return reject("unknownRef", `unknown entity ${command.entity}`);
      }
      if (!entity) {
        return reject("invariant", `entity ${command.entity} has no stats`);
      }
      const eff = effective(state, command.entity, command.stat);
      const step = int(writer.working.rng, 20);
      writer.set(["rng"], step.rng);
      const face = step.value;
      const total = face + eff.value;
      const selector = selectorForStat(command.stat);
      const modifiers: Modifier[] = [
        { slug: "base", type: "untyped", selector, value: eff.base, source: "base" },
        ...eff.applied.map((mod) => ({
          slug: mod.slug,
          type: mod.type,
          selector,
          value: mod.value,
          source: mod.from,
        })),
      ];
      const record: RollRecord = {
        formula: `1d20+${eff.value}`,
        faces: [face],
        modifiers,
        total,
      };
      if (command.label !== undefined) {
        record.label = command.label;
      }
      if (command.dc !== undefined) {
        record.dc = command.dc;
        record.degree = degreeOf(total, command.dc, face);
      }
      writer.setDice([record]);
      return {
        perceiverMapIds: [resolveMapId(state, command.entity) ?? WORLD_MAP_ID],
        actorEntityId: command.entity,
        type: "rollCheck",
        payload: { kind: "checkRolled", by: command.entity, stat: command.stat, roll: record },
      };
    }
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
      writer.set(["maps", id], checked.map);
      return { perceiverMapIds: unique([command.parentId]), type: "createMap", payload: command };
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
          writer.del(full);
        } else {
          writer.set(full, patch.value);
        }
      }
      const updated = writer.working.maps[command.mapId];
      const checked = validateMapNode(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      if (canonicalJson(checked.map) !== canonicalJson(updated)) {
        writer.set(["maps", command.mapId], checked.map);
      }
      return { perceiverMapIds: [command.mapId], type: "editMap", payload: command };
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
      writer.set(["maps", command.mapId, "parentId"], command.newParent);
      return { perceiverMapIds: [command.mapId, command.newParent], type: "moveMap", payload: command };
    }
    case "spawnEntity": {
      if (!("freeform" in command.from)) {
        return reject("invariant", "template spawn is milestone M4");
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
      writer.set(["entities", id], built.entity);
      const map = resolveMapId(writer.working, id);
      return { perceiverMapIds: unique([map]), actorEntityId: id, type: "spawnEntity", payload: command };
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
      writer.del(["entities", command.id]);
      return { perceiverMapIds: unique([map]), type: "removeEntity", payload: command };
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
      writer.set(["entities", command.id, "location"], command.to);
      if (writer.working.entities[command.id] && wouldCycle(writer.working, command.id)) {
        return reject("invariant", `moving ${command.id} would create a carry cycle`);
      }
      const dest = resolveMapId(writer.working, command.id);
      return {
        perceiverMapIds: unique([origin, dest]),
        actorEntityId: command.id,
        type: "moveEntity",
        payload: command,
      };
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
        writer.set(["entities", command.id, "persona"], command.text);
      } else if (entity) {
        writer.set(["entities", command.id, "notes", command.which], command.text);
      } else {
        writer.set(["maps", command.id, "notes", command.which], command.text);
      }
      writer.warnings.push(...notesLint(command.text));
      const mapIdFor = entity ? resolveMapId(writer.working, command.id) : command.id;
      return {
        perceiverMapIds: unique([mapIdFor]),
        actorEntityId: entity ? command.id : undefined,
        type: "editNotes",
        payload: command,
      };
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
      writer.set(["entities", command.id, ...parts], command.value);
      const updated = writer.working.entities[command.id];
      const checked = validateEntity(updated);
      if (!checked.ok) {
        return reject("schema", checked.detail);
      }
      return {
        perceiverMapIds: unique([resolveMapId(writer.working, command.id)]),
        actorEntityId: command.id,
        type: "setField",
        payload: command,
      };
    }
    case "killEntity": {
      const entity = creatureOf(state, command.id);
      if (!state.entities[command.id]) {
        return reject("unknownRef", `unknown entity ${command.id}`);
      }
      if (!entity) {
        return reject("invariant", `cannot kill ${state.entities[command.id]?.kind} ${command.id}`);
      }
      if (!hasEffect(entity, "dead")) {
        const next: EffectInstance[] = [...entity.fields.effects, instantiateCondition(`eff_${env.cmdId}`, "dead")];
        writer.engineSet(command.id, "fields.effects", next, "effects pinned, dead not added");
      }
      return {
        perceiverMapIds: unique([resolveMapId(writer.working, command.id)]),
        actorEntityId: command.id,
        type: "killEntity",
        payload: command,
      };
    }
    case "addEffect": {
      const planned = planAddEffect(writer, state, command.target, command.effect, env.cmdId);
      if ("ok" in planned) {
        return planned;
      }
      return {
        perceiverMapIds: unique([resolveMapId(writer.working, command.target)]),
        actorEntityId: command.target,
        type: planned.type,
        payload: planned.payload,
      };
    }
    case "removeEffect": {
      const entity = creatureOf(state, command.target);
      if (!state.entities[command.target]) {
        return reject("unknownRef", `unknown entity ${command.target}`);
      }
      if (!entity) {
        return reject("invariant", `entity ${command.target} cannot have effects`);
      }
      const found = entity.fields.effects.find((effect) => effect.id === command.effectId);
      if (!found) {
        return reject("unknownRef", `unknown effect ${command.effectId}`);
      }
      const next = entity.fields.effects.filter((effect) => effect.id !== command.effectId);
      writer.engineSet(
        command.target,
        "fields.effects",
        next,
        `effects pinned, ${found.slug} not removed`,
      );
      return {
        perceiverMapIds: unique([resolveMapId(writer.working, command.target)]),
        actorEntityId: command.target,
        type: "removeEffect",
        payload: { kind: "effectRemoved", target: command.target, effectId: command.effectId, reason: "command" },
      };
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
        writer.set(["entities", command.id, "pins"], next);
      }
      return {
        perceiverMapIds: unique([resolveMapId(state, command.id)]),
        actorEntityId: command.id,
        type: command.kind,
        payload: { kind: "pinChanged", id: command.id, path: command.path, pinned: command.kind === "pin" },
      };
    }
    case "override":
    case "undo":
    case "rewind":
      return reject("invariant", `${command.kind} is not planned as a patch`);
    default:
      return reject("schema", "unsupported command");
  }
}

function planAddEffect(
  writer: DraftWriter,
  _state: WorldState,
  target: string,
  spec: AddEffectSpec,
  cmdIdValue: string,
): CommandResult | { type: string; payload: unknown } {
  const added = applyAddEffect(writer, target, spec, `eff_${cmdIdValue}`);
  if (!added.ok) {
    return reject(added.reason ?? "schema", added.detail);
  }
  return { type: added.type, payload: added.payload };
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
  if (command.kind === "moveEntity") {
    return "location";
  }
  if (command.kind === "addEffect" || command.kind === "removeEffect" || command.kind === "killEntity") {
    return "fields.effects";
  }
  return null;
}

function pinTargetId(command: Command): string | undefined {
  if ("id" in command && typeof command.id === "string") {
    return command.id;
  }
  if ("target" in command && typeof command.target === "string") {
    return command.target;
  }
  return undefined;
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

function finalize(state: WorldState, session: Session, visibility: Visibility): CommandResult {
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
    const causedBy = draft.causedBy ?? (rootSeq !== undefined && draft !== session.drafts[0] ? rootSeq : undefined);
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
  return { ok: true, events, state: cursor, warnings: session.warnings };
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

function stampRoot(opts: QueueOpts, env: CommandEnvelope, authority: Authority): QueueOpts {
  return {
    ...opts,
    rootSource: env.source,
    rootActor: env.actor,
    rootAuthority: authority,
  };
}

function finishQueue(state: WorldState, session: Session, _env: CommandEnvelope, halt: ReturnType<typeof runQueue>, visibility: Visibility): CommandResult {
  if (!halt.ok) {
    return reject(halt.reason, halt.detail);
  }
  return finalize(state, session, visibility);
}

function runEngineAction(
  state: WorldState,
  env: CommandEnvelope,
  command: Command,
  authority: Authority,
  visibility: Visibility,
): CommandResult {
  const session = new Session(env.cmdId, state, false);
  const rootSeq = state.version + 1;

  if (command.kind === "addEffect") {
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.target,
          rootSeq,
          queue: [{ id: "add", kind: "addEffect", depth: 0, params: { target: command.target, effect: command.effect } }],
        },
        env,
        authority,
      ),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "removeEffect") {
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.target,
          rootSeq,
          queue: [
            {
              id: "rm",
              kind: "removeEffect",
              depth: 0,
              params: { target: command.target, effectId: command.effectId },
            },
          ],
        },
        env,
        authority,
      ),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "castSpell") {
    const actor = creatureOf(state, command.actor);
    if (!state.entities[command.actor]) {
      return reject("unknownRef", `unknown entity ${command.actor}`);
    }
    if (!actor) {
      return reject("invariant", `entity ${command.actor} cannot cast`);
    }
    const built = spellSteps(command.spell, command.target);
    if ("ok" in built) {
      return reject("schema", built.detail);
    }
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.actor,
          rootSeq,
          queue: cloneSteps(built),
          wrapRoot: {
            type: "castSpell",
            payload: command,
            perceiverMapIds: unique([resolveMapId(state, command.actor), command.target ? resolveMapId(state, command.target) : undefined]),
            actorEntityId: command.actor,
          },
        },
        env,
        authority,
      ),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "raiseShield") {
    const actor = creatureOf(state, command.actor);
    if (!state.entities[command.actor]) {
      return reject("unknownRef", `unknown entity ${command.actor}`);
    }
    if (!actor?.fields.shield) {
      return reject("invariant", `entity ${command.actor} has no shield`);
    }
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.actor,
          rootSeq,
          queue: cloneSteps(raiseShieldSteps()),
          wrapRoot: {
            type: "raiseShield",
            payload: command,
            perceiverMapIds: unique([resolveMapId(state, command.actor)]),
            actorEntityId: command.actor,
          },
        },
        env,
        authority,
      ),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "damage") {
    if (!state.entities[command.target]) {
      return reject("unknownRef", `unknown entity ${command.target}`);
    }
    const hasFormula = command.formula !== undefined;
    const hasAmount = command.amount !== undefined;
    if (hasFormula === hasAmount) {
      return reject("schema", "damage needs exactly one of formula or amount");
    }
    const halt = runQueue(
      session,
      stampRoot(
        {
          actor: command.target,
          rootSeq,
          queue: damageSteps({
            target: command.target,
            formula: command.formula,
            amount: command.amount,
            type: command.type,
            nonlethal: command.nonlethal,
          }),
          wrapRoot: {
            type: "damage",
            payload: command,
            perceiverMapIds: unique([resolveMapId(state, command.target)]),
            actorEntityId: command.target,
          },
        },
        env,
        authority,
      ),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "startTurn" || command.kind === "endTurn") {
    const actor = creatureOf(state, command.actor);
    if (!state.entities[command.actor]) {
      return reject("unknownRef", `unknown entity ${command.actor}`);
    }
    if (!actor) {
      return reject("invariant", `entity ${command.actor} has no turn`);
    }
    const point = command.kind === "startTurn" ? "turnStart" : "turnEnd";
    const work = collectTurnWork(state, command.actor, point);
    const writer = session.begin();
    if (command.kind === "startTurn") {
      writer.engineSet(command.actor, "fields.actions", { left: 3, reaction: true }, "actions pinned, turn reset skipped");
    }
    for (const tick of work.ticks) {
      writer.engineSet(tick.entityId, "fields.effects", tick.effects, "effects pinned, duration tick skipped");
    }
    const queue = turnTimingSteps(writer.working, command.actor, point, work);
    const pending: PendingAction = { rootSeq, actor: command.actor, queue, stepsRun: 0 };
    writer.set(["pending"], queue.length > 0 ? pending : null);
    session.commit(writer, {
      type: command.kind === "startTurn" ? "turnStarted" : "turnEnded",
      payload: { kind: command.kind === "startTurn" ? "turnStarted" : "turnEnded", actor: command.actor },
      eventCmdId: env.cmdId,
      perceiverMapIds: unique([resolveMapId(writer.working, command.actor)]),
      actorEntityId: command.actor,
      source: env.source,
      actor: env.actor,
      authority,
    });
    if (queue.length === 0) {
      return finalize(state, session, visibility);
    }
    const halt = runQueue(
      session,
      stampRoot({ actor: command.actor, rootSeq, causedBy: rootSeq }, env, authority),
    );
    return finishQueue(state, session, env, halt, visibility);
  }
  if (command.kind === "cancelAction") {
    const pending = state.pending;
    if (!pending) {
      return reject("noPendingAction", "no pending action");
    }
    if (pending.rootSeq !== command.rootSeq) {
      return reject("badDecision", "rootSeq does not match the pending action");
    }
    const writer = session.begin();
    writer.set(["pending"], null);
    session.commit(writer, {
      type: "actionCancelled",
      payload: { kind: "actionCancelled", rootSeq: command.rootSeq, why: "cancelAction" },
      eventCmdId: env.cmdId,
      perceiverMapIds: unique([resolveMapId(state, pending.actor)]),
      actorEntityId: pending.actor,
      source: env.source,
      actor: env.actor,
      authority,
      causedBy: pending.rootSeq,
    });
    return finalize(state, session, visibility);
  }
  if (command.kind === "resolveDecision") {
    return runResolve(state, session, env, command, authority, visibility);
  }
  return reject("schema", `unsupported engine action ${command.kind}`);
}

function runResolve(
  state: WorldState,
  session: Session,
  env: CommandEnvelope,
  command: Extract<Command, { kind: "resolveDecision" }>,
  authority: Authority,
  visibility: Visibility,
): CommandResult {
  const pending = state.pending;
  if (!pending?.paused) {
    return reject("noPendingAction", "no pending decision");
  }
  if (pending.rootSeq !== command.rootSeq || pending.paused.decision.id !== command.decisionId) {
    return reject("badDecision", "decision does not match the pending action");
  }
  const decision = pending.paused.decision;
  const next: PendingAction = JSON.parse(JSON.stringify(pending)) as PendingAction;
  delete next.paused;
  const context = decision.context as Record<string, unknown> | undefined;
  const kind = context && typeof context["kind"] === "string" ? context["kind"] : undefined;
  let optionId: string | undefined;
  let atoms: StepAtom[] = [];
  if ("optionId" in command.answer) {
    optionId = command.answer.optionId;
    const option = decision.options?.find((item) => item.id === optionId);
    if (!option) {
      return reject("badDecision", `unknown option ${optionId}`);
    }
    atoms = option.steps.map((step) => ({ kind: step.kind, params: step.params, ...(step.on ? { on: step.on } : {}) })) as StepAtom[];
  } else {
    for (const atom of command.answer.steps) {
      const err = validateAtom(atom, decision.allowed, decision.bounds);
      if (err) {
        return reject("badDecision", err);
      }
    }
    atoms = command.answer.steps;
  }

  const writer = session.begin();
  if (kind === "hookOrder") {
    const ids = Array.isArray(context?.["effectIds"]) ? (context["effectIds"] as string[]) : [];
    next.reactionOrder = optionId === "order-1-0" ? [ids[1] ?? ids[0] ?? "", ids[0] ?? ""] : ids;
  }
  if (kind === "reaction") {
    const effectId = String(context?.["effectId"] ?? "");
    const bearerId = String(context?.["bearerId"] ?? "");
    const stepId = String(context?.["stepId"] ?? "");
    const reduceBy = Number(context?.["reduceBy"] ?? 0);
    const amount = Number(context?.["amount"] ?? 0);
    const damageType = typeof context?.["damageType"] === "string" ? context["damageType"] : "untyped";
    const offer = Array.isArray(context?.["offer"]) ? (context["offer"] as StepAtom[]) : [];
    next.consumedReactionEffects = [...(next.consumedReactionEffects ?? []), effectId];
    next.answeredStepIds = [...(next.answeredStepIds ?? []), stepId];
    if (optionId === "use") {
      const bearer = creatureOf(writer.working, bearerId);
      const still = bearer?.fields.effects.some((effect) => effect.id === effectId);
      const hasReaction = bearer ? creatureActions(bearer).reaction : false;
      if (!bearer || !still || !hasReaction) {
        writer.warnings.push("reaction no longer valid; continuing without it");
      } else {
        writer.engineSet(
          bearerId,
          "fields.actions",
          { left: creatureActions(bearer).left, reaction: false },
          "actions pinned, reaction not spent",
        );
        const remaining = Math.max(0, amount - reduceBy);
        const current = next.queue[0];
        if (current && current.kind === "applyDamage") {
          current.params["amount"] = remaining;
          current.params["afterIwr"] = remaining;
        }
        const hydrated = hydrateAtoms(offer, (current?.depth ?? 0) + 1, "rx_");
        const filled: Step[] = hydrated.map((step) => ({
          ...step,
          params: resolveParams(step.params, {
            state: writer.working,
            actor: pending.actor,
            self: bearerId,
            target: bearerId,
            remaining,
            damageType,
            effect: bearer.fields.effects.find((effect) => effect.id === effectId),
          }),
        }));
        next.queue = [...filled, ...next.queue];
      }
    }
  } else if (atoms.length > 0 && kind !== "hookOrder") {
    const hydrated = hydrateAtoms(atoms, 0, "ans_");
    next.queue = [...hydrated, ...next.queue];
  }

  writer.set(["pending"], next.queue.length > 0 || next.paused ? next : null);
  session.commit(writer, {
    type: "decisionResolved",
    payload: { kind: "decisionResolved", decisionId: command.decisionId, answer: command.answer },
    eventCmdId: env.cmdId,
    perceiverMapIds: unique([resolveMapId(writer.working, pending.actor)]),
    actorEntityId: pending.actor,
    source: env.source,
    actor: env.actor,
    authority,
    causedBy: pending.rootSeq,
  });
  if (writer.working.pending === null) {
    return finalize(state, session, visibility);
  }
  const halt = runQueue(
    session,
    stampRoot(
      { actor: pending.actor, rootSeq: pending.rootSeq, causedBy: pending.rootSeq, cancelOnPreFail: true },
      env,
      authority,
    ),
  );
  return finishQueue(state, session, env, halt, visibility);
}

function fireActionConsequences(session: Session, command: Command): void {
  if (command.kind === "killEntity") {
    // Only leave initiative if the kill actually landed (a pinned `fields.effects` skips it).
    const killed = creatureOf(session.working, command.id);
    if (killed && hasEffect(killed, "dead")) {
      removeFromInitiative(session, command.id);
    }
    return;
  }
  if (command.kind === "addEffect") {
    const entity = creatureOf(session.working, command.target);
    if (!entity) {
      return;
    }
    const addedSlug = "slug" in command.effect ? command.effect.slug : undefined;
    if (addedSlug === "dead" && hasEffect(entity, "dead")) {
      removeFromInitiative(session, command.target);
    }
    afterDyingChanged(session, command.target);
  }
}

function commitPrimary(
  session: Session,
  writer: DraftWriter,
  env: CommandEnvelope,
  planned: { perceiverMapIds: string[]; actorEntityId?: string; type: string; payload: unknown },
  authority: Authority,
): void {
  const override = env.command.kind === "override";
  session.commit(writer, {
    type: override ? "override" : planned.type,
    payload: override ? env.command : planned.payload,
    eventCmdId: env.cmdId,
    perceiverMapIds: planned.perceiverMapIds,
    actorEntityId: planned.actorEntityId,
    source: env.source,
    actor: env.actor,
    authority,
  });
}

function runPlanned(
  state: WorldState,
  env: CommandEnvelope,
  command: Command,
  asOverride: boolean,
  authority: Authority,
  visibility: Visibility,
): CommandResult {
  const session = new Session(env.cmdId, state, asOverride);
  const writer = session.begin();
  const planned = planCommand(writer, state, command, env);
  if ("ok" in planned) {
    return planned;
  }
  commitPrimary(session, writer, env, planned, authority);
  if (!asOverride) {
    fireActionConsequences(session, command);
  }
  return finalize(state, session, visibility);
}

/**
 * Policy, then the handler, then hard invariants.
 * `undo` / `rewind` return a directive; they do not append events.
 * Override applies inner patches and fires no consequences.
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
      return reject("schema", `cannot override ${inner.kind}`);
    }
    if (isSenselessOverride(inner.kind) || NOT_OVERRIDABLE.has(inner.kind)) {
      return reject("schema", `overriding ${inner.kind} makes no sense; use setField/addEffect override`);
    }
    if (env.source === "ai" && isPlayerOnly(inner.kind)) {
      return reject("requiresOverride", "only a player can do that");
    }
    const planned = runPlanned(state, env, inner, true, "override", env.visibility);
    if (!planned.ok) {
      return planned;
    }
    if (!env.command.pin) {
      return planned;
    }
    const path = pinPathFor(inner);
    const id = pinTargetId(inner);
    if (!path || id === undefined) {
      return reject("invariant", "pin on override requires a field path");
    }
    const after = planned.state;
    const entity = after.entities[id];
    if (!entity) {
      return reject("invariant", "pin target is not an entity");
    }
    if (entity.pins.includes(path)) {
      return planned;
    }
    const recorded = recordSet(after, ["entities", id, "pins"], [...entity.pins, path]);
    const primary = planned.events[0];
    if (!primary) {
      return planned;
    }
    primary.patches = [...primary.patches, recorded.patch];
    primary.inversePatches = [...primary.inversePatches, recorded.inverse];
    const next = normalizeState({ ...applyPatches(after, [recorded.patch]), version: after.version });
    const hard = hardInvariants(next);
    if (!hard.ok) {
      return hard;
    }
    return { ...planned, events: [primary, ...planned.events.slice(1)], state: next };
  }

  let visibility = env.visibility;
  if (env.command.kind === "roll") {
    visibility = env.command.visibility ?? (env.source === "ai" ? "gm" : env.visibility);
  }
  const authority = authorityFor(env.source, false);
  if (ENGINE_QUEUE.has(env.command.kind)) {
    return runEngineAction(state, env, env.command, authority, visibility);
  }
  return runPlanned(state, env, env.command, false, authority, visibility);
}

/**
 * Apply damage as an engine event (no command). Used by tests in M2; M3/M5 reuse
 * the writer-level helper in `rules/damage.ts`.
 */
export function applyDamage(state: WorldState, target: string, opts: DamageOpts): CommandResult {
  const cmdIdValue = `dmg${state.version + 1}`;
  const session = new Session(cmdIdValue, state, false);
  const writer = session.begin();
  const applied = writeDamage(writer, target, opts);
  if ("ok" in applied) {
    return reject("unknownRef", applied.detail);
  }
  const payload: Record<string, unknown> = {
    kind: "damageDealt",
    target,
    raw: opts.amount,
    afterIwr: opts.amount,
    crit: opts.crit === true,
  };
  if (opts.type !== undefined) {
    payload["type"] = opts.type;
  }
  if (opts.nonlethal !== undefined) {
    payload["nonlethal"] = opts.nonlethal;
  }
  session.commit(writer, {
    type: "damageDealt",
    payload,
    eventCmdId: cmdIdValue,
    perceiverMapIds: [resolveMapId(writer.working, target) ?? WORLD_MAP_ID],
    actorEntityId: target,
    source: "engine",
    actor: { kind: "engine" },
    authority: "engine",
  });
  afterDamage(session, applied);
  return finalize(state, session, "all");
}
