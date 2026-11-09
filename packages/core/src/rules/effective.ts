import { isCreature } from "../location.ts";
import type {
  AppliedModifier,
  CreatureEntity,
  EffectiveStat,
  EntityId,
  ModifierSource,
  ModifierType,
  Selector,
  WorldState,
} from "../types.ts";
import { attributeNumber } from "../location.ts";
import { effectLabel } from "./effects.ts";
import { whenMatches } from "./hooks.ts";
import { collectHooks } from "./scope.ts";

interface ResolvedMod {
  slug: string;
  type: ModifierType;
  selector: Selector;
  value: number;
  from: string;
  source?: ModifierSource;
}

function selectorsFor(stat: string): { selectors: Set<string>; dc: boolean; inner: string } {
  let inner = stat;
  let dc = false;
  if (stat.startsWith("dc:")) {
    dc = true;
    inner = stat.slice(3);
  }
  const selectors = new Set<string>();
  if (inner === "ac") {
    selectors.add("ac");
    selectors.add("all-dcs");
  } else if (inner === "perception") {
    selectors.add("perception");
    selectors.add(dc ? "all-dcs" : "all-checks");
  } else if (inner === "fortitude" || inner === "reflex" || inner === "will") {
    selectors.add(inner);
    selectors.add("saving-throw");
    selectors.add(dc ? "all-dcs" : "all-checks");
  } else if (inner.startsWith("skill:")) {
    selectors.add(inner);
    selectors.add(dc ? "all-dcs" : "all-checks");
  } else if (inner.startsWith("attack:")) {
    selectors.add("attack-roll");
    selectors.add(dc ? "all-dcs" : "all-checks");
  } else if (inner === "spell-attack") {
    selectors.add("attack-roll");
    selectors.add(dc ? "all-dcs" : "all-checks");
  } else if (inner === "spell") {
    // `dc:spell` uses the stored spell DC and all-dcs modifiers.
    selectors.add("all-dcs");
  } else if (inner === "speed") {
    selectors.add("speed");
  } else {
    selectors.add(inner);
    selectors.add(dc ? "all-dcs" : "all-checks");
  }
  return { selectors, dc, inner };
}

function baseFor(entity: CreatureEntity, inner: string): number {
  if (inner === "ac") {
    return entity.fields.ac;
  }
  if (inner === "perception") {
    return entity.fields.perception;
  }
  if (inner === "fortitude" || inner === "reflex" || inner === "will") {
    return entity.fields.saves[inner];
  }
  if (inner === "speed") {
    return entity.fields.speed;
  }
  if (inner.startsWith("skill:")) {
    const name = inner.slice("skill:".length);
    return entity.fields.skills[name] ?? 0;
  }
  if (inner.startsWith("attack:")) {
    const strikeId = inner.slice("attack:".length);
    const strike = entity.fields.strikes.find((item) => item.id === strikeId);
    return strike?.attackBonus ?? 0;
  }
  if (inner === "spell-attack") {
    return entity.fields.spellcasting?.attack ?? 0;
  }
  if (inner === "spell") {
    return entity.fields.spellcasting?.dc ?? 0;
  }
  return 0;
}

function resolveValue(
  raw: number | "$value" | "-$value" | { attr: string },
  effectValue: number | undefined,
  entity: CreatureEntity,
): number {
  if (raw === "$value") {
    return effectValue ?? 0;
  }
  if (raw === "-$value") {
    return -(effectValue ?? 0);
  }
  if (typeof raw === "object" && raw && "attr" in raw) {
    const spec = raw as { attr: string; neg?: boolean };
    const n = attributeNumber(entity, spec.attr);
    return spec.neg === true ? -n : n;
  }
  return raw;
}

function bearerName(state: WorldState, kind: "entity" | "map", id: string): string {
  if (kind === "map") {
    return state.maps[id]?.name || id;
  }
  return state.entities[id]?.name || id;
}

function foreignFrom(state: WorldState, item: ReturnType<typeof collectHooks>[number]): { from: string; source: ModifierSource } {
  const name = bearerName(state, item.bearer.kind, item.bearer.id);
  const reach = item.hook.reach ?? "self";
  if (reach === "aura") {
    return { from: `${item.effect.slug} (aura ${name})`, source: { kind: "aura", id: item.bearer.id, name } };
  }
  if (item.bearer.kind === "map") {
    return { from: `${item.effect.slug} (map ${name})`, source: { kind: "map", id: item.bearer.id, name } };
  }
  const entity = state.entities[item.bearer.id];
  const kind = entity && !isCreature(entity) ? entity.kind : entity && isCreature(entity) ? "creature" : "item";
  const labelKind = kind === "feature" ? "feature" : kind === "creature" ? "creature" : "item";
  return {
    from: `${item.effect.slug} (${labelKind} ${name})`,
    source: { kind: labelKind, id: item.bearer.id, name },
  };
}

function collect(state: WorldState, entity: CreatureEntity, wanted: Set<string>): ResolvedMod[] {
  const out: ResolvedMod[] = [];
  const dummyStep = { kind: "attackRoll" as const, params: { who: entity.id, target: entity.id } };
  for (const item of collectHooks(state, [entity.id])) {
    if (item.hook.kind !== "modifier") {
      continue;
    }
    if (!wanted.has(item.hook.mod.selector)) {
      continue;
    }
    if (!whenMatches(item.hook.when, { actor: entity.id, appliesTo: item.appliesToAll, step: dummyStep, state })) {
      continue;
    }
    const own = item.bearer.kind === "entity" && item.bearer.id === entity.id && (item.hook.reach ?? "self") === "self";
    const foreign = own ? undefined : foreignFrom(state, item);
    const mod: ResolvedMod = {
      slug: item.hook.mod.slug,
      type: item.hook.mod.type,
      selector: item.hook.mod.selector,
      value: resolveValue(item.hook.mod.value, item.effect.value, entity),
      from: own ? effectLabel(item.effect) : (foreign?.from ?? effectLabel(item.effect)),
    };
    if (foreign) {
      mod.source = foreign.source;
    }
    out.push(mod);
  }
  return out;
}

function entry(mod: ResolvedMod): AppliedModifier {
  const row: AppliedModifier = { slug: mod.slug, type: mod.type, value: mod.value, from: mod.from };
  if (mod.source) {
    row.source = mod.source;
  }
  return row;
}

function stack(mods: ResolvedMod[]): {
  applied: EffectiveStat["applied"];
  ignored: EffectiveStat["ignored"];
} {
  const applied: EffectiveStat["applied"] = [];
  const ignored: EffectiveStat["ignored"] = [];
  const untyped: ResolvedMod[] = [];
  const byType = new Map<ModifierType, ResolvedMod[]>();
  for (const mod of mods) {
    if (mod.type === "untyped") {
      untyped.push(mod);
    } else {
      const list = byType.get(mod.type) ?? [];
      list.push(mod);
      byType.set(mod.type, list);
    }
  }
  for (const mod of untyped) {
    applied.push(entry(mod));
  }
  for (const group of byType.values()) {
    const bonuses = group.filter((mod) => mod.value > 0);
    const penalties = group.filter((mod) => mod.value < 0);
    const zeros = group.filter((mod) => mod.value === 0);
    pickBest(bonuses, "max", applied, ignored);
    pickBest(penalties, "min", applied, ignored);
    for (const mod of zeros) {
      ignored.push({ ...entry(mod), why: "stacking" });
    }
  }
  return { applied, ignored };
}

function pickBest(
  group: ResolvedMod[],
  which: "max" | "min",
  applied: EffectiveStat["applied"],
  ignored: EffectiveStat["ignored"],
): void {
  if (group.length === 0) {
    return;
  }
  let best = group[0];
  if (!best) {
    return;
  }
  for (let i = 1; i < group.length; i += 1) {
    const candidate = group[i];
    if (!candidate) {
      continue;
    }
    if (which === "max" ? candidate.value > best.value : candidate.value < best.value) {
      best = candidate;
    }
  }
  applied.push(entry(best));
  for (const mod of group) {
    if (mod === best) {
      continue;
    }
    ignored.push({ ...entry(mod), why: "stacking" });
  }
}

/**
 * Pure effective-stat computation. Never stored. `stat` is `ac`, `perception`,
 * `fortitude`/`reflex`/`will`, `skill:<name>`, `attack:<strikeId>`, `speed`,
 * or `dc:<stat>` (10 + the check, using all-dcs not all-checks).
 */
export function effective(state: WorldState, id: EntityId, stat: string): EffectiveStat {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return { stat, base: 0, value: 0, applied: [], ignored: [] };
  }
  const { selectors, dc, inner } = selectorsFor(stat);
  const base = baseFor(entity, inner);
  const { applied, ignored } = stack(collect(state, entity, selectors));
  const bonus = applied.reduce((sum, mod) => sum + mod.value, 0);
  // `dc:spell` stores the actual DC (e.g. 17), not a bonus that needs +10.
  const addTen = dc && inner !== "ac" && inner !== "spell";
  const value = (addTen ? 10 + base : base) + bonus;
  return { stat, base: addTen ? 10 + base : base, value, applied, ignored };
}
