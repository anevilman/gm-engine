import type { Command, Grid, MapBackground, Square } from "../types.ts";

/** Bundled placeholder art, served by the exe at this path. */
export const CELLAR_BACKGROUND_ASSET = "/assets/placeholder-battlemap-cellar.jpg";

export const CELLAR_BACKGROUND: MapBackground = { asset: CELLAR_BACKGROUND_ASSET };

export const CELLAR_COLS = 16;
export const CELLAR_ROWS = 12;

export const GOBLIN_CELLAR_SPAWNS = [
  { name: "Goblin A", side: "a", x: 6, y: 5 },
  { name: "Goblin B", side: "b", x: 11, y: 4 },
] as const;

/** Walls on the edges, barrels/crates in the top-left, broken table lower-right. */
export function cellarBlockedSquares(): Square[] {
  const blocked: Square[] = [];
  for (let x = 0; x < CELLAR_COLS; x += 1) {
    blocked.push({ x, y: 0 }, { x, y: CELLAR_ROWS - 1 });
  }
  for (let y = 1; y < CELLAR_ROWS - 1; y += 1) {
    blocked.push({ x: 0, y }, { x: CELLAR_COLS - 1, y });
  }
  for (let x = 1; x <= 4; x += 1) {
    for (let y = 1; y <= 2; y += 1) {
      blocked.push({ x, y });
    }
  }
  for (let x = 9; x <= 11; x += 1) {
    for (let y = 7; y <= 9; y += 1) {
      blocked.push({ x, y });
    }
  }
  return blocked;
}

export function cellarGrid(): Grid {
  return { cols: CELLAR_COLS, rows: CELLAR_ROWS, squareFt: 5, blocked: cellarBlockedSquares() };
}

export function goblinCellarCreateMap(parentMapId = "world"): Command {
  return {
    kind: "createMap",
    parentMapId,
    name: "Cellar",
    mapKind: "battlemap",
    grid: cellarGrid(),
    background: CELLAR_BACKGROUND,
  };
}

export function goblinCellarSpawn(mapId: string, index: 0 | 1): Command {
  const spawn = GOBLIN_CELLAR_SPAWNS[index];
  return {
    kind: "spawnEntity",
    from: { templateId: "goblin-warrior" },
    at: { kind: "map", mapId, at: { x: spawn.x, y: spawn.y } },
    name: spawn.name,
    side: spawn.side,
  };
}

export function goblinCellarStartEncounter(mapId: string, participants: string[]): Command {
  return { kind: "startEncounter", mapId, participants };
}
