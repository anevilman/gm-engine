import { isCreature } from "../location.ts";
import type { EffectInstance, Step, WorldState } from "../types.ts";
import { creatureOf } from "./actors.ts";
import { timingSteps } from "./hooks/timing.hook.ts";

export interface TurnPrep {
  expiring: { entityId: string; effectId: string; effect: EffectInstance }[];
  ticks: { entityId: string; effects: EffectInstance[]; kind: "entity" | "map" }[];
}

function scanBearer(
  id: string,
  effects: readonly EffectInstance[],
  actor: string,
  point: "turnStart" | "turnEnd",
  kind: "entity" | "map",
  expiring: TurnPrep["expiring"],
  ticks: TurnPrep["ticks"],
): void {
  let changed = false;
  const next: EffectInstance[] = [];
  for (const effect of effects) {
    const duration = effect.duration;
    if (duration.kind === "untilTurnStart" && point === "turnStart" && duration.of === actor) {
      expiring.push({ entityId: id, effectId: effect.id, effect });
      next.push(effect);
      continue;
    }
    if (duration.kind === "untilTurnEnd" && point === "turnEnd" && duration.of === actor) {
      expiring.push({ entityId: id, effectId: effect.id, effect });
      next.push(effect);
      continue;
    }
    if (duration.kind === "rounds" && duration.endsAt === point && duration.of === actor) {
      if (duration.n <= 1) {
        expiring.push({ entityId: id, effectId: effect.id, effect });
        next.push(effect);
        continue;
      }
      next.push({ ...effect, duration: { ...duration, n: duration.n - 1 } });
      changed = true;
      continue;
    }
    next.push(effect);
  }
  if (changed) {
    ticks.push({ entityId: id, effects: next, kind });
  }
}

/**
 * Expiry uses `duration.of` on every entity, then every map. Creatures with
 * no matching duration contribute nothing, so a log of creature-only effects
 * expires in the same order as before. turnStart/turnEnd timing pushes stay
 * on the actor's own effects.
 */
export function collectTurnWork(state: WorldState, actor: string, point: "turnStart" | "turnEnd"): TurnPrep {
  const expiring: TurnPrep["expiring"] = [];
  const ticks: TurnPrep["ticks"] = [];
  for (const entity of Object.values(state.entities)) {
    const effects = isCreature(entity) ? entity.fields.effects : entity.kind === "activity" ? [] : (entity.fields.effects ?? []);
    scanBearer(entity.id, effects, actor, point, "entity", expiring, ticks);
  }
  for (const map of Object.values(state.maps)) {
    scanBearer(map.id, map.effects ?? [], actor, point, "map", expiring, ticks);
  }
  return { expiring, ticks };
}

export function turnTimingSteps(state: WorldState, actor: string, point: "turnStart" | "turnEnd", work: TurnPrep): Step[] {
  const actorEntity = creatureOf(state, actor);
  const own = actorEntity ? actorEntity.fields.effects : [];
  return timingSteps(state, actor, point, work.expiring, own);
}
