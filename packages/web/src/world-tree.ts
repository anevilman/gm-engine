import { mapChildren } from "@gm-engine/core";
import type { DetailReview, Entity, LinkReview, MapNode, WorldState } from "./model.ts";

export type WorldTreeNode = {
  key: string;
  kind: "map" | "entity" | "pending";
  refId: string;
  name: string;
  sourceGeneratorId?: string;
  /** loose, fallback, noCandidate, nameCollision, skipped, pinned, failed. */
  flags?: string[];
  /** Placement reason, then each link as `type target: reason`. */
  detail?: string;
  children: WorldTreeNode[];
};

export type WorldTree = {
  roots: WorldTreeNode[];
  loose: WorldTreeNode[];
};

function pendingNodes(hostId: string, runs: Record<string, unknown>[] | undefined): WorldTreeNode[] {
  return (runs ?? []).map((run, index) => {
    const generator = typeof run["generator"] === "string" ? run["generator"] : "";
    return {
      key: `${hostId}:pending:${index}`,
      kind: "pending" as const,
      refId: hostId,
      name: generator ? `deferred ${generator}` : "deferred",
      ...(generator ? { sourceGeneratorId: generator } : {}),
      children: [],
    };
  });
}

function narrativePinned(pins: string[] | undefined): boolean {
  return (pins ?? []).some(
    (path) => path === "name" || path.startsWith("name.") || path === "description" || path.startsWith("description."),
  );
}

function reviewLine(reason: string, model: string | undefined, attempt: number | undefined, failures: { attempt: number; kind: string }[] | undefined): string {
  const fails = (failures ?? []).map((row) => `${row.attempt} ${row.kind}`).join(", ");
  const modelBit = model ? ` · ${model}` : "";
  const attemptBit = attempt === undefined ? "" : ` · attempt ${attempt}`;
  return `${reason}${modelBit}${attemptBit}${fails ? ` [${fails}]` : ""}`;
}

function reviewOf(
  record:
    | {
        unplaced?: boolean;
        linkReview?: LinkReview;
        detailReview?: DetailReview;
        nameFromGm?: true;
        descriptionFromGm?: true;
        pins?: string[];
      }
    | undefined,
  world: WorldState,
  id: string,
): { flags?: string[]; detail?: string } {
  const flags: string[] = [];
  if (record?.unplaced === true) {
    flags.push("loose");
  }
  if (record?.linkReview?.fallback === true) {
    flags.push("fallback");
  }
  if (record?.linkReview?.flag === "noCandidate") {
    flags.push("noCandidate");
  }
  const detail = record?.detailReview;
  if (detail?.flag === "nameCollision") {
    flags.push("nameCollision");
  }
  if (detail?.skipped && detail.skipped.length > 0) {
    flags.push("skipped");
  }
  if (detail && (record?.nameFromGm === true || record?.descriptionFromGm === true || narrativePinned(record?.pins))) {
    flags.push("pinned");
  }
  if (detail && (detail.failures?.length ?? 0) > 0 && !detail.model && detail.flag !== "nameCollision") {
    flags.push("failed");
  }
  const parts: string[] = [];
  if (record?.linkReview?.reason) {
    parts.push(reviewLine(record.linkReview.reason, record.linkReview.model, record.linkReview.attempt, record.linkReview.failures));
  }
  for (const link of world.links ?? []) {
    if (link.sourceId !== id) {
      continue;
    }
    const mark = link.fallback === true ? " fallback" : "";
    const fails = (link.failures ?? []).map((row) => `${row.attempt} ${row.kind}`).join(", ");
    parts.push(`${link.type} ${link.targetId}: ${link.reason}${mark}${fails ? ` [${fails}]` : ""}`);
  }
  if (detail?.reason) {
    parts.push(reviewLine(detail.reason, detail.model, detail.attempt, detail.failures));
  }
  return {
    ...(flags.length > 0 ? { flags } : {}),
    ...(parts.length > 0 ? { detail: parts.join("; ") } : {}),
  };
}

function entityNode(world: WorldState, entity: Entity): WorldTreeNode {
  const review = reviewOf(entity, world, entity.id);
  return {
    key: entity.id,
    kind: "entity",
    refId: entity.id,
    name: entity.name,
    ...(entity.sourceGeneratorId ? { sourceGeneratorId: entity.sourceGeneratorId } : {}),
    ...review,
    children: pendingNodes(entity.id, entity.pendingGenerators),
  };
}

function entitiesHere(world: WorldState, mapId: string): Entity[] {
  return Object.values(world.entities)
    .filter(
      (entity) =>
        entity.kind !== "activity" &&
        entity.unplaced !== true &&
        entity.location.kind === "map" &&
        entity.location.mapId === mapId,
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function mapNode(world: WorldState, id: string, seen: Set<string>): WorldTreeNode | null {
  const map: MapNode | undefined = world.maps[id];
  if (!map || seen.has(id)) {
    return null;
  }
  seen.add(id);
  const children: WorldTreeNode[] = [];
  for (const childId of mapChildren(world, id)) {
    const child = mapNode(world, childId, seen);
    if (child) {
      children.push(child);
    }
  }
  for (const entity of entitiesHere(world, id)) {
    children.push(entityNode(world, entity));
  }
  children.push(...pendingNodes(id, map.pendingGenerators));
  const review = reviewOf(map, world, map.id);
  return {
    key: map.id,
    kind: "map",
    refId: map.id,
    name: map.name,
    ...(map.sourceGeneratorId ? { sourceGeneratorId: map.sourceGeneratorId } : {}),
    ...review,
    children,
  };
}

function byLink(a: MapNode, b: MapNode): number {
  const bySeq = (a.linkSeq ?? 0) - (b.linkSeq ?? 0);
  if (bySeq !== 0) {
    return bySeq;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Maps under `worldMapId`, then loose maps and unplaced entities. Activity entities are omitted. */
export function projectWorldTree(world: WorldState): WorldTree {
  const seen = new Set<string>();
  const roots: WorldTreeNode[] = [];
  const root = mapNode(world, world.worldMapId, seen);
  if (root) {
    roots.push(root);
  }
  const loose: WorldTreeNode[] = [];
  const looseMaps = Object.values(world.maps)
    .filter((map) => map.unplaced === true && !seen.has(map.id))
    .sort(byLink);
  for (const map of looseMaps) {
    const node = mapNode(world, map.id, seen);
    if (node) {
      loose.push(node);
    }
  }
  const looseEntities = Object.values(world.entities)
    .filter((entity) => entity.kind !== "activity" && entity.unplaced === true)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const entity of looseEntities) {
    loose.push(entityNode(world, entity));
  }
  return { roots, loose };
}

export function findWorldNode(nodes: WorldTreeNode[], key: string): WorldTreeNode | null {
  for (const node of nodes) {
    if (node.key === key) {
      return node;
    }
    const child = findWorldNode(node.children, key);
    if (child) {
      return child;
    }
  }
  return null;
}
