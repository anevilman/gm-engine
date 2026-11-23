import { PHYSICAL_DAMAGE_TYPES } from "../types.ts";

/** Exact type, or the physical group (bludgeoning / piercing / slashing). */
export function typeMatches(filter: string, damageType: string): boolean {
  if (filter === damageType) {
    return true;
  }
  if (filter === "physical") {
    return (PHYSICAL_DAMAGE_TYPES as readonly string[]).includes(damageType);
  }
  return false;
}

function groupMatches(filter: string, damageType: string): boolean {
  if (filter === "all" || filter === "all-damage") {
    return true;
  }
  return typeMatches(filter, damageType);
}

/**
 * An immunity, weakness, or resistance entry applies to this damage instance.
 * `all` and `all-damage` match every type. `physical` matches bludgeoning,
 * piercing, and slashing. An exception uses the same match and excludes the entry.
 */
export function iwrApplies(filter: string, damageType: string, exceptions?: readonly string[]): boolean {
  if (exceptions?.some((exception) => groupMatches(exception, damageType))) {
    return false;
  }
  return groupMatches(filter, damageType);
}
