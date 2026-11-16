import { isCreature, isUnconsciousOrDead } from "./location.ts";
import { getActivityRegistry } from "./registry.ts";
import { prepareActivity, type ActivityDef } from "./rules/activity-def.ts";
import type { TemplateRecord } from "./templates.ts";
import type { ActivityCost, EntityId, WorldState } from "./types.ts";

/**
 * A serializable description the UI can render and post as a `startActivity` command.
 * End-turn is the `end-turn` activity (not a separate command kind).
 *
 * `targetSets` is one candidate list per legal target combination (empty when the
 * activity takes none). `params` lists alternative param objects (e.g. `{ weapon }`
 * per legal strike). `needs: "square"` means the UI picks a map square and posts x/y.
 */
export type LegalCommand = {
  kind: "startActivity";
  activity: string;
  label: string;
  actor: EntityId;
  targetSets: EntityId[][];
  params?: Record<string, unknown>[];
  cost?: ActivityCost;
  needs?: "square";
  reason?: string;
};

function labelOf(kind: string): string {
  return kind
    .split("-")
    .map((part) => (part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
    .join(" ");
}

function isOffered(def: ActivityDef): boolean {
  if (def.offer === true) {
    return true;
  }
  const cost = def.cost;
  if (!cost || "free" in cost || "reaction" in cost) {
    // Reactions are offered by their trigger as a decision card (resolveDecision), never as a quick action.
    return false;
  }
  return true;
}

/** Offered activities (never reactions) need the actor's turn. */
function turnAllows(state: WorldState, actorId: EntityId): boolean {
  const encounter = state.encounter;
  if (!encounter) {
    return true;
  }
  if (!encounter.order.includes(actorId)) {
    return true;
  }
  return encounter.order[encounter.turnIndex] === actorId;
}

function livingCreatures(state: WorldState): EntityId[] {
  const ids: EntityId[] = [];
  for (const entity of Object.values(state.entities)) {
    if (isCreature(entity) && !isUnconsciousOrDead(entity)) {
      ids.push(entity.id);
    }
  }
  return ids.sort();
}

function weaponChoices(def: ActivityDef, actorId: EntityId, state: WorldState): (string | undefined)[] {
  if (!def.weapons) {
    return [undefined];
  }
  const actor = state.entities[actorId];
  if (!actor || !isCreature(actor)) {
    return [];
  }
  const pool =
    def.weapons === "melee" ? actor.fields.strikes.filter((item) => item.kind === "melee") : actor.fields.strikes;
  return pool.map((item) => item.id);
}

/**
 * Activities the actor can start right now. Data-driven from the activity registry:
 * cost, turn order and `requirements` go through `prepareActivity` (the same gate
 * `launchActivity`/`execute` uses). Free, reaction and command-owned activities are omitted
 * unless `def.offer` is set (end-turn). Square activities return `{ needs: "square" }`.
 */
export function legalCommands(
  state: WorldState,
  actorId: EntityId,
  templates?: readonly TemplateRecord[],
): LegalCommand[] {
  void templates;
  const out: LegalCommand[] = [];
  for (const def of getActivityRegistry<ActivityDef>().values()) {
    if (!isOffered(def) || !turnAllows(state, actorId)) {
      continue;
    }
    if (def.targets?.kind === "square") {
      const checked = prepareActivity(state, def, { actor: actorId, targets: [], params: { x: 0, y: 0 } });
      if (!checked.ok) {
        continue;
      }
      const command: LegalCommand = {
        kind: "startActivity",
        activity: def.kind,
        label: labelOf(def.kind),
        actor: actorId,
        targetSets: [],
        needs: "square",
      };
      if (def.cost) {
        command.cost = def.cost;
      }
      out.push(command);
      continue;
    }
    const weapons = weaponChoices(def, actorId, state);
    if (weapons.length === 0) {
      continue;
    }
    for (const weapon of weapons) {
      const params = weapon === undefined ? undefined : { weapon };
      const targetSets: EntityId[][] = [];
      if (def.targets?.kind === "creature") {
        for (const target of livingCreatures(state)) {
          const checked = prepareActivity(state, def, {
            actor: actorId,
            targets: [target],
            params,
          });
          if (checked.ok) {
            targetSets.push([target]);
          }
        }
        if (targetSets.length === 0) {
          continue;
        }
      } else {
        const checked = prepareActivity(state, def, { actor: actorId, targets: [], params });
        if (!checked.ok) {
          continue;
        }
      }
      const command: LegalCommand = {
        kind: "startActivity",
        activity: def.kind,
        label: labelOf(def.kind),
        actor: actorId,
        targetSets,
      };
      if (params) {
        command.params = [params];
      }
      if (def.cost) {
        command.cost = def.cost;
      }
      out.push(command);
    }
  }
  return out;
}
