import type { Command } from "../types.ts";
import { goblinCellarCreateMap } from "./goblin-cellar-fight.ts";

export const FIGHTER_SKELETON_SPAWNS = [
  { templateId: "fighter", name: "Fighter", side: "a", x: 6, y: 6 },
  { templateId: "skeleton-guard", name: "Skeleton", side: "b", x: 7, y: 6 },
  { templateId: "goblin-warrior", name: "Goblin A", side: "b", x: 8, y: 6 },
  { templateId: "goblin-warrior", name: "Goblin B", side: "b", x: 7, y: 5 },
] as const;

export function fighterSkeletonCreateMap(parentMapId = "world"): Command {
  return goblinCellarCreateMap(parentMapId);
}

export function fighterSkeletonSpawn(mapId: string, index: 0 | 1 | 2 | 3): Command {
  const spawn = FIGHTER_SKELETON_SPAWNS[index];
  return {
    kind: "spawnEntity",
    from: { templateId: spawn.templateId },
    at: { kind: "map", mapId, at: { x: spawn.x, y: spawn.y } },
    name: spawn.name,
    side: spawn.side,
  };
}

export function fighterSkeletonStartEncounter(mapId: string, participants: string[]): Command {
  return { kind: "startEncounter", mapId, participants };
}
