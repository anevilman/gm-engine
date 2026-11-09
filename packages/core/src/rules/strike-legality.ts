import type { CreatureEntity, Entity, RejectReason, StrikeTemplate, WorldState } from "../types.ts";
import { gridDistanceFt, rangeIncrementCount, squareOf } from "./grid.ts";

export type StrikeLegality = "skip" | { ok: true } | { ok: false; reason: "outOfReach"; detail: string };

/** Geometry applies only when both creatures stand on the same gridded map. */
export function placedAttackLegality(
  state: WorldState,
  actor: Entity,
  target: Entity,
  strike: Pick<StrikeTemplate, "kind" | "rangeIncrement">,
): StrikeLegality {
  const from = squareOf(actor);
  const to = squareOf(target);
  if (!from || !to || from.mapId !== to.mapId) {
    return "skip";
  }
  const map = state.maps[from.mapId];
  if (!map?.grid) {
    return "skip";
  }
  const feet = gridDistanceFt(from, to);
  if (strike.kind === "ranged") {
    const increment = strike.rangeIncrement ?? 0;
    const increments = rangeIncrementCount(feet, increment);
    if (feet <= 0 || increment <= 0 || increments > 6) {
      return { ok: false, reason: "outOfReach", detail: `range ${feet} ft is beyond 6 increments of ${increment} ft` };
    }
    return { ok: true };
  }
  if (feet <= 0 || feet > 5) {
    return { ok: false, reason: "outOfReach", detail: `melee reach is 5 ft, target is ${feet} ft away` };
  }
  return { ok: true };
}

/** Ammo and grid reach for a strike already chosen onto the activity params. */
export function attackRequirements(
  q: { actor: CreatureEntity; targets: Entity[]; state: WorldState; params?: Record<string, unknown> },
): true | string | { reason: RejectReason; detail: string } {
  const strike = q.params?.["strike"] as StrikeTemplate | undefined;
  if (!strike) {
    return true;
  }
  if (strike.ammo) {
    const left = q.actor.fields.ammo?.[strike.ammo] ?? 0;
    if (left <= 0) {
      return { reason: "invariant", detail: "no arrows" };
    }
  }
  const target = q.targets[0];
  if (!target) {
    return true;
  }
  const legal = placedAttackLegality(q.state, q.actor, target, strike);
  if (legal === "skip" || legal.ok) {
    return true;
  }
  return legal;
}
