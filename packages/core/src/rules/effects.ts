import type { DraftWriter } from "../draft.ts";
import { isCreature } from "../location.ts";
import type { AddEffectSpec, CreatureEntity, EffectInstance, WorldState } from "../types.ts";
import { instantiateCondition, isConditionSlug } from "./conditions.ts";
import { instantiateTestEffect, RAISE_A_SHIELD } from "./test-content.ts";

function creatureOf(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

function isTemplateSpec(effect: AddEffectSpec): effect is { templateId: string; value?: number } {
  return "templateId" in effect && !("slug" in effect);
}

function isShorthand(effect: AddEffectSpec): effect is { slug: string; value?: number } {
  return "slug" in effect && !("hooks" in effect) && !("kind" in effect) && !("duration" in effect);
}

export function buildEffect(
  spec: AddEffectSpec | string,
  id: string,
  valueOverride?: number,
  bearer?: string,
): { ok: true; effect: EffectInstance } | { ok: false; detail: string } {
  if (typeof spec === "string") {
    return buildEffect({ slug: spec, ...(valueOverride !== undefined ? { value: valueOverride } : {}) }, id, valueOverride, bearer);
  }
  if (isTemplateSpec(spec)) {
    return { ok: false, detail: "template effects arrive in M4" };
  }
  if (isShorthand(spec)) {
    const value = valueOverride ?? spec.value;
    if (isConditionSlug(spec.slug)) {
      return { ok: true, effect: instantiateCondition(id, spec.slug, value) };
    }
    const test = instantiateTestEffect(id, spec.slug, value, bearer);
    if (test) {
      return { ok: true, effect: test };
    }
    return { ok: false, detail: `unknown condition ${spec.slug}` };
  }
  const incoming: EffectInstance = { ...(spec as Omit<EffectInstance, "id">), id };
  if (valueOverride !== undefined) {
    incoming.value = valueOverride;
  }
  return { ok: true, effect: incoming };
}

export function applyAddEffect(
  writer: DraftWriter,
  target: string,
  spec: AddEffectSpec | string,
  effectId: string,
  valueOverride?: number,
): { ok: true; type: string; payload: unknown; effect?: EffectInstance } | { ok: false; detail: string; reason?: "unknownRef" | "invariant" | "schema" } {
  const entity = creatureOf(writer.working, target);
  if (!writer.working.entities[target]) {
    return { ok: false, reason: "unknownRef", detail: `unknown entity ${target}` };
  }
  if (!entity) {
    return { ok: false, reason: "invariant", detail: `entity ${target} cannot have effects` };
  }
  if (typeof spec === "string" && spec === RAISE_A_SHIELD && entity.fields.shield) {
    valueOverride = valueOverride ?? entity.fields.shield.hardness;
  }
  const built = buildEffect(spec, effectId, valueOverride, target);
  if (!built.ok) {
    return { ok: false, reason: "schema", detail: built.detail };
  }
  const incoming = built.effect;
  const valuedCondition =
    (incoming.kind === "condition" && isConditionSlug(incoming.slug) && incoming.value !== undefined) ||
    (incoming.slug === "test-nauseated" && incoming.value !== undefined);
  if (valuedCondition) {
    const existing = entity.fields.effects.find((effect) => effect.slug === incoming.slug);
    if (existing) {
      const from = existing.value ?? 0;
      const to = Math.max(from, incoming.value ?? 0);
      if (to !== from) {
        const next = entity.fields.effects.map((effect) => (effect.id === existing.id ? { ...effect, value: to } : effect));
        writer.engineSet(target, "fields.effects", next, `effects pinned, ${incoming.slug} not changed`);
      }
      return {
        ok: true,
        type: "effectChanged",
        payload: { kind: "effectChanged", target, effectId: existing.id, from, to },
        effect: { ...existing, value: to },
      };
    }
  }
  const next = [...entity.fields.effects, incoming];
  writer.engineSet(target, "fields.effects", next, `effects pinned, ${incoming.slug} not added`);
  return {
    ok: true,
    type: "addEffect",
    payload: { kind: "effectAdded", target, effect: incoming },
    effect: incoming,
  };
}

export function applyRemoveEffect(
  writer: DraftWriter,
  target: string,
  which: { effectId?: string; slug?: string },
  reason: "command" | "expired" | "hook" = "command",
): { ok: true; type: string; payload: unknown } | { ok: false; detail: string; reason?: "unknownRef" | "invariant" } {
  const entity = creatureOf(writer.working, target);
  if (!writer.working.entities[target]) {
    return { ok: false, reason: "unknownRef", detail: `unknown entity ${target}` };
  }
  if (!entity) {
    return { ok: false, reason: "invariant", detail: `entity ${target} cannot have effects` };
  }
  const found = entity.fields.effects.find((effect) =>
    which.effectId ? effect.id === which.effectId : which.slug ? effect.slug === which.slug : false,
  );
  if (!found) {
    return { ok: false, reason: "unknownRef", detail: `unknown effect ${which.effectId ?? which.slug ?? ""}` };
  }
  const next = entity.fields.effects.filter((effect) => effect.id !== found.id);
  writer.engineSet(target, "fields.effects", next, `effects pinned, ${found.slug} not removed`);
  return {
    ok: true,
    type: "removeEffect",
    payload: { kind: "effectRemoved", target, effectId: found.id, reason },
  };
}

export function applyAdjustEffect(
  writer: DraftWriter,
  target: string,
  which: { effectId?: string; slug?: string },
  by: number,
): { ok: true; type: string; payload: unknown; removed: boolean } | { ok: false; detail: string; reason?: "unknownRef" | "invariant" } {
  const entity = creatureOf(writer.working, target);
  if (!writer.working.entities[target]) {
    return { ok: false, reason: "unknownRef", detail: `unknown entity ${target}` };
  }
  if (!entity) {
    return { ok: false, reason: "invariant", detail: `entity ${target} cannot have effects` };
  }
  const found = entity.fields.effects.find((effect) =>
    which.effectId ? effect.id === which.effectId : which.slug ? effect.slug === which.slug : false,
  );
  if (!found) {
    // Tolerant: override already removed it.
    return {
      ok: true,
      type: "stepSkipped",
      payload: { kind: "stepSkipped", why: "effect missing", target },
      removed: false,
    };
  }
  const from = found.value ?? 0;
  const to = from + by;
  if (to <= 0) {
    const next = entity.fields.effects.filter((effect) => effect.id !== found.id);
    writer.engineSet(target, "fields.effects", next, `effects pinned, ${found.slug} not removed`);
    return {
      ok: true,
      type: "removeEffect",
      payload: { kind: "effectRemoved", target, effectId: found.id, reason: "expired", from, to: 0 },
      removed: true,
    };
  }
  const next = entity.fields.effects.map((effect) => (effect.id === found.id ? { ...effect, value: to } : effect));
  writer.engineSet(target, "fields.effects", next, `effects pinned, ${found.slug} not changed`);
  return {
    ok: true,
    type: "effectChanged",
    payload: { kind: "effectChanged", target, effectId: found.id, from, to },
    removed: false,
  };
}

export function creatureActions(entity: CreatureEntity): { left: number; reaction: boolean } {
  // M5 will move this onto the encounter turn. Absent fields mean a full complement.
  return entity.fields.actions ?? { left: 3, reaction: true };
}
