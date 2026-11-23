import type { Entity, MapNode, WorldState } from "./model.ts";

export function isCreature(entity: Entity): boolean {
  return entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature";
}

export function actionsOf(entity: Entity): { left: number; reaction: boolean } {
  return entity.fields.actions ?? { left: 3, reaction: true };
}

export function isDead(entity: Entity): boolean {
  const attrs = entity.fields.attributes ?? {};
  return attrs["dead"] === true || (typeof attrs["dead"] === "number" && attrs["dead"] > 0);
}

const NUMBERED = new Set(["frightened", "dying", "wounded"]);

export function conditionsOf(entity: Entity): string[] {
  const out: string[] = [];
  const attrs = entity.fields.attributes ?? {};
  for (const [slug, value] of Object.entries(attrs)) {
    if (value === true) {
      out.push(slug);
    } else if (typeof value === "number" && value > 0) {
      out.push(NUMBERED.has(slug) ? `${slug} ${value}` : value === 1 ? slug : `${slug} ${value}`);
    }
  }
  for (const effect of entity.fields.effects ?? []) {
    if (["frightened", "off-guard", "prone", "dying", "dead", "unconscious", "wounded"].includes(effect.slug) && !out.some((row) => row.startsWith(effect.slug))) {
      out.push(effect.value !== undefined ? `${effect.slug} ${effect.value}` : effect.slug);
    }
  }
  const impliedOffGuard = out.some((row) => row === "prone" || row.startsWith("prone ") || row === "unconscious" || row.startsWith("unconscious "));
  if (impliedOffGuard && !out.some((row) => row === "off-guard" || row.startsWith("off-guard "))) {
    out.push("off-guard");
  }
  return out;
}

export interface IwrEntry {
  iwr: "immunity" | "weakness" | "resistance";
  type: string;
  value?: number;
  exceptions?: string[];
}

/** Immunity, weakness, and resistance entries carried as `iwr` hooks. */
export function iwrOf(entity: Entity): IwrEntry[] {
  const out: IwrEntry[] = [];
  for (const effect of entity.fields.effects ?? []) {
    for (const hook of effect.hooks ?? []) {
      if (hook.kind !== "iwr") {
        continue;
      }
      if (hook.iwr !== "immunity" && hook.iwr !== "weakness" && hook.iwr !== "resistance") {
        continue;
      }
      if (typeof hook.type !== "string" || hook.type.length === 0) {
        continue;
      }
      const row: IwrEntry = { iwr: hook.iwr, type: hook.type };
      if (typeof hook.value === "number") {
        row.value = hook.value;
      }
      if (hook.exceptions && hook.exceptions.length > 0) {
        row.exceptions = hook.exceptions;
      }
      out.push(row);
    }
  }
  return out;
}

/** "immune poison; weak bludgeoning 2; resist slashing 5". */
export function iwrText(entity: Entity): string {
  return iwrOf(entity)
    .map((row) => {
      const label = row.iwr === "immunity" ? "immune" : row.iwr === "weakness" ? "weak" : "resist";
      const value = row.iwr === "immunity" || row.value === undefined ? "" : ` ${row.value}`;
      const except = row.exceptions && row.exceptions.length > 0 ? ` except ${row.exceptions.join(", ")}` : "";
      return `${label} ${row.type}${value}${except}`;
    })
    .join("; ");
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "");
  return letters.join("") || "?";
}

export function sideColor(side: string | undefined): string {
  if (side === "a") {
    return "#6ea8ff";
  }
  if (side === "b") {
    return "#ff8d8d";
  }
  return "#c5c9d3";
}

export function onMap(entity: Entity, mapId: string): boolean {
  return entity.location.kind === "map" && entity.location.mapId === mapId;
}

export function breadcrumb(state: WorldState, mapId: string): MapNode[] {
  const chain: MapNode[] = [];
  const seen = new Set<string>();
  let current: string | null = mapId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const node: MapNode | undefined = state.maps[current];
    if (!node) {
      break;
    }
    chain.push(node);
    current = node.parentId;
  }
  return chain.reverse();
}

export function childrenOf(state: WorldState, mapId: string): MapNode[] {
  return Object.values(state.maps)
    .filter((map) => map.parentId === mapId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function currentTurnId(state: WorldState): string | undefined {
  if (!state.encounter) {
    return undefined;
  }
  return state.encounter.order[state.encounter.turnIndex];
}
