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
