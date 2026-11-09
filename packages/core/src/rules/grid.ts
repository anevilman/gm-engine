import type { Entity, Grid, Square } from "../types.ts";

/** PF2e alternating diagonal: first diagonal 5 ft, second 10 ft, then 5, then 10. */
export function gridDistanceFt(a: Square, b: Square): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const diag = Math.min(dx, dy);
  const orth = Math.abs(dx - dy);
  return 5 * (orth + diag + Math.floor(diag / 2));
}

export function rangeIncrementCount(distanceFt: number, incrementFt: number): number {
  if (distanceFt <= 0 || incrementFt <= 0) {
    return 1;
  }
  return Math.ceil(distanceFt / incrementFt);
}

export function squareOf(entity: Entity | undefined): { mapId: string; x: number; y: number } | null {
  if (!entity || entity.location.kind !== "map" || !entity.location.at) {
    return null;
  }
  return { mapId: entity.location.mapId, x: entity.location.at.x, y: entity.location.at.y };
}

function keyOf(x: number, y: number): string {
  return `${x},${y}`;
}

/**
 * Cheapest path in feet, or null when no path fits in `maxFt`.
 * Diagonal parity: the first diagonal costs 5, the second 10.
 * Blocked and occupied squares cannot be entered.
 */
export function pathCostFt(
  from: Square,
  to: Square,
  maxFt: number,
  grid: Grid,
  blocked: ReadonlySet<string>,
  occupied: ReadonlySet<string>,
): number | null {
  if (from.x === to.x && from.y === to.y) {
    return null;
  }
  if (to.x < 0 || to.y < 0 || to.x >= grid.cols || to.y >= grid.rows) {
    return null;
  }
  const destKey = keyOf(to.x, to.y);
  if (blocked.has(destKey) || occupied.has(destKey)) {
    return null;
  }
  const best = new Map<string, number>();
  const heap: { x: number; y: number; parity: number; cost: number }[] = [{ x: from.x, y: from.y, parity: 0, cost: 0 }];
  best.set(`${from.x},${from.y},0`, 0);
  while (heap.length > 0) {
    heap.sort((a, b) => a.cost - b.cost);
    const cur = heap.shift();
    if (!cur) {
      break;
    }
    const curKey = `${cur.x},${cur.y},${cur.parity}`;
    if (cur.cost !== best.get(curKey)) {
      continue;
    }
    if (cur.x === to.x && cur.y === to.y && cur.cost > 0) {
      return cur.cost;
    }
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const x = cur.x + dx;
        const y = cur.y + dy;
        if (x < 0 || y < 0 || x >= grid.cols || y >= grid.rows) {
          continue;
        }
        const square = keyOf(x, y);
        if (blocked.has(square) || occupied.has(square)) {
          continue;
        }
        const diag = dx !== 0 && dy !== 0;
        const step = diag ? (cur.parity === 0 ? 5 : 10) : 5;
        const cost = cur.cost + step;
        if (cost > maxFt) {
          continue;
        }
        const parity = diag ? 1 - cur.parity : cur.parity;
        const nextKey = `${x},${y},${parity}`;
        if (cost >= (best.get(nextKey) ?? Infinity)) {
          continue;
        }
        best.set(nextKey, cost);
        heap.push({ x, y, parity, cost });
      }
    }
  }
  return null;
}

/** Lowest y, then lowest x, among squares a Step can reach. */
export function firstStepSquare(
  from: Square,
  grid: Grid,
  blocked: ReadonlySet<string>,
  occupied: ReadonlySet<string>,
): Square | undefined {
  for (let y = 0; y < grid.rows; y += 1) {
    for (let x = 0; x < grid.cols; x += 1) {
      if (x === from.x && y === from.y) {
        continue;
      }
      if (Math.abs(x - from.x) > 1 || Math.abs(y - from.y) > 1) {
        continue;
      }
      const cost = pathCostFt(from, { x, y }, 5, grid, blocked, occupied);
      if (cost === 5) {
        return { x, y };
      }
    }
  }
  return undefined;
}
