import type { DraftWriter, EventDraft } from "../draft.ts";
import { effectValue, hasEffect, isCreature } from "../location.ts";
import type { CreatureEntity, EffectInstance, WorldState } from "../types.ts";
import { instantiateCondition } from "./conditions.ts";
import type { DamageResult } from "./damage.ts";

export interface ConsequenceSink {
  working: WorldState;
  cmdId: string;
  nextConsequenceId(): string;
  begin(): DraftWriter;
  commit(
    writer: DraftWriter,
    meta: {
      type: string;
      payload: unknown;
      eventCmdId: string;
      perceiverMapIds: string[];
      actorEntityId?: string;
    },
  ): void;
}

function dyingThreshold(entity: CreatureEntity): number {
  const doomed = effectValue(entity, "doomed") ?? 0;
  return 4 - doomed;
}

function upsertCondition(entity: CreatureEntity, slug: "dead" | "unconscious" | "dying", id: string, value?: number): EffectInstance[] {
  const existing = entity.fields.effects.find((effect) => effect.slug === slug);
  if (existing) {
    if (value === undefined || (existing.value ?? 0) >= value) {
      return entity.fields.effects;
    }
    return entity.fields.effects.map((effect) => (effect.id === existing.id ? { ...effect, value } : effect));
  }
  return [...entity.fields.effects, instantiateCondition(id, slug, value)];
}

function creature(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

/** Add `dead` if missing. Returns whether the write happened (false if pinned or already dead). */
export function addDead(writer: DraftWriter, target: string, effectId: string): boolean {
  const entity = creature(writer.working, target);
  if (!entity || hasEffect(entity, "dead")) {
    return false;
  }
  return writer.engineSet(
    target,
    "fields.effects",
    upsertCondition(entity, "dead", effectId),
    "effects pinned, dead not added",
  );
}

function addUnconscious(writer: DraftWriter, target: string, effectId: string): boolean {
  const entity = creature(writer.working, target);
  if (!entity || hasEffect(entity, "unconscious")) {
    return false;
  }
  return writer.engineSet(
    target,
    "fields.effects",
    upsertCondition(entity, "unconscious", effectId),
    "effects pinned, unconscious not added",
  );
}

function setDying(writer: DraftWriter, target: string, effectId: string, value: number): boolean {
  const entity = creature(writer.working, target);
  if (!entity) {
    return false;
  }
  const current = effectValue(entity, "dying");
  if (current !== undefined && current >= value) {
    return false;
  }
  return writer.engineSet(
    target,
    "fields.effects",
    upsertCondition(entity, "dying", effectId, value),
    `effects pinned, dying ${value} not applied`,
  );
}

function emit(
  sink: ConsequenceSink,
  writer: DraftWriter,
  type: string,
  payload: unknown,
  target: string,
): void {
  const entity = sink.working.entities[target];
  const mapId = entity && entity.location.kind === "map" ? entity.location.mapId : undefined;
  const draft: Omit<EventDraft, "source" | "actor" | "authority" | "patches" | "inversePatches" | "dice" | "skipped"> = {
    type,
    payload,
    eventCmdId: sink.nextConsequenceId(),
    perceiverMapIds: mapId ? [mapId] : [],
    actorEntityId: target,
  };
  sink.commit(writer, draft);
}

/**
 * If an encounter is running and `target` is in the order, remove it and
 * adjust `turnIndex`. Ending the encounter when a side is empty is M5.
 */
export function removeFromInitiative(sink: ConsequenceSink, target: string): void {
  const encounter = sink.working.encounter;
  if (!encounter) {
    return;
  }
  const idx = encounter.order.indexOf(target);
  if (idx === -1) {
    return;
  }
  const writer = sink.begin();
  const order = encounter.order.filter((id) => id !== target);
  let turnIndex = encounter.turnIndex - (idx < encounter.turnIndex ? 1 : 0);
  if (order.length === 0) {
    turnIndex = 0;
  } else if (turnIndex >= order.length || turnIndex < 0) {
    turnIndex = 0;
  }
  writer.set(["encounter", "order"], order);
  writer.set(["encounter", "turnIndex"], turnIndex);
  emit(sink, writer, "fieldsPatched", { kind: "fieldsPatched", id: "encounter", reason: "dead-out-of-initiative", target }, target);
}

export function die(sink: ConsequenceSink, target: string): void {
  const entity = creature(sink.working, target);
  if (!entity || hasEffect(entity, "dead")) {
    return;
  }
  const writer = sink.begin();
  const wrote = addDead(writer, target, `eff_${sink.cmdId}_dead`);
  if (!wrote) {
    if (writer.skipped.length > 0) {
      emit(
        sink,
        writer,
        "stepSkipped",
        { kind: "stepSkipped", why: "effects pinned, dead not added", target, skipped: writer.skipped },
        target,
      );
    }
    return;
  }
  emit(sink, writer, "died", { kind: "died", target }, target);
  removeFromInitiative(sink, target);
}

export function knockOut(sink: ConsequenceSink, target: string): void {
  const entity = creature(sink.working, target);
  if (!entity || hasEffect(entity, "unconscious") || hasEffect(entity, "dead")) {
    return;
  }
  const writer = sink.begin();
  const wrote = addUnconscious(writer, target, `eff_${sink.cmdId}_unconscious`);
  if (!wrote && writer.skipped.length === 0) {
    return;
  }
  emit(sink, writer, "effectAdded", { kind: "effectAdded", target, reason: "knockOut" }, target);
}

export function startDying(sink: ConsequenceSink, target: string, crit: boolean): void {
  const entity = creature(sink.working, target);
  if (!entity || entity.kind !== "pc" || hasEffect(entity, "dead")) {
    return;
  }
  const wounded = effectValue(entity, "wounded") ?? 0;
  const bump = (crit ? 2 : 1);
  const existing = effectValue(entity, "dying");
  const nextValue = existing === undefined ? bump + wounded : existing + bump;
  const writer = sink.begin();
  const dyingId = `eff_${sink.cmdId}_dying`;
  const wroteDying = setDying(writer, target, dyingId, nextValue);
  const afterDying = creature(writer.working, target);
  if (afterDying && !hasEffect(afterDying, "unconscious")) {
    addUnconscious(writer, target, `eff_${sink.cmdId}_unconscious`);
  }
  if (wroteDying || writer.skipped.length > 0 || writer.patches.length > 0) {
    emit(
      sink,
      writer,
      "effectAdded",
      { kind: "effectAdded", target, reason: "startDying", dying: nextValue, crit },
      target,
    );
  }
  const latest = creature(sink.working, target);
  if (latest) {
    const dying = effectValue(latest, "dying");
    if (dying !== undefined && dying >= dyingThreshold(latest)) {
      die(sink, target);
    }
  }
}

export function afterDamage(sink: ConsequenceSink, result: DamageResult): void {
  if (!result.reducedToZero) {
    return;
  }
  const entity = creature(sink.working, result.target);
  if (!entity || hasEffect(entity, "dead")) {
    return;
  }
  if (entity.kind === "pc") {
    startDying(sink, result.target, result.crit);
    return;
  }
  if (result.nonlethal) {
    knockOut(sink, result.target);
    return;
  }
  die(sink, result.target);
}

export function afterDeadAdded(sink: ConsequenceSink, target: string): void {
  const entity = creature(sink.working, target);
  if (!entity || !hasEffect(entity, "dead")) {
    return;
  }
  removeFromInitiative(sink, target);
}

export function afterDyingChanged(sink: ConsequenceSink, target: string): void {
  const entity = creature(sink.working, target);
  if (!entity || hasEffect(entity, "dead")) {
    return;
  }
  const dying = effectValue(entity, "dying");
  if (dying === undefined) {
    return;
  }
  if (dying >= dyingThreshold(entity)) {
    die(sink, target);
  }
}


