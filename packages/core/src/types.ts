/**
 * Id aliases. They are plain strings so Zod output and JSON round-trips stay
 * assignable; call sites still use these names so the kinds stay obvious.
 */
export type EntityId = string;
export type MapId = string;
export type PlayerId = string;
export type CmdId = string;

export function entityId(id: string): EntityId {
  return id;
}
export function mapId(id: string): MapId {
  return id;
}
export function playerId(id: string): PlayerId {
  return id;
}
export function cmdId(id: string): CmdId {
  return id;
}

export interface Square {
  x: number;
  y: number;
}

export type Source = "engine" | "ai" | "player";
export type Authority = "ai" | "engine" | "player" | "override";

export type Actor =
  | { kind: "player"; playerId: PlayerId }
  | { kind: "ai"; agent: "director" | "jev" | `npc:${string}` }
  | { kind: "engine" };

export type Visibility = "all" | "gm" | { players: PlayerId[] };

export type MapKind = "region" | "settlement" | "site" | "room" | "battlemap";

export interface Grid {
  cols: number;
  rows: number;
  squareFt: 5;
  blocked: Square[];
}

export interface Notes {
  public: string;
  gm: string;
}

export interface MapNode {
  id: MapId;
  parentId: MapId | null;
  name: string;
  kind: MapKind;
  grid?: Grid;
  notes: Notes;
}

export type Location =
  | { kind: "map"; mapId: MapId; at?: Square }
  | { kind: "carried"; by: EntityId };

export type Size = "tiny" | "sm" | "med" | "lg" | "huge" | "grg";

export type ConditionSlug =
  | "off-guard"
  | "prone"
  | "frightened"
  | "dying"
  | "wounded"
  | "doomed"
  | "unconscious"
  | "dead";

export interface ConditionInstance {
  slug: ConditionSlug;
  value?: number;
  source?: string;
}

export interface ControllerPlayer {
  kind: "player";
  playerId: PlayerId;
}
export interface ControllerGm {
  kind: "gm";
}
export type Controller = ControllerPlayer | ControllerGm;

export interface Hp {
  current: number;
  temp: number;
  max: number;
}

export interface CreatureFields {
  level: number;
  size: Size;
  traits: string[];
  ac: number;
  hp: Hp;
  perception: number;
  saves: { fortitude: number; reflex: number; will: number };
  speed: number;
  skills: Record<string, number>;
  immunities: string[];
  resistances: { type: string; value: number }[];
  weaknesses: { type: string; value: number }[];
  strikes: StrikeTemplate[];
  conditions: ConditionInstance[];
  gold?: number;
  inventory?: unknown;
  rest?: unknown;
}

export interface StrikeTemplate {
  id: string;
  name: string;
  kind: "melee" | "ranged";
  attackBonus: number;
  damage: { dice: string; type: string }[];
  traits: string[];
  rangeIncrement?: number;
}

export interface ItemFields {
  bulk?: number;
  quantity: number;
  value?: { gp: number };
  strikeId?: string;
}

export interface FeatureFields {
  blocksMovement: boolean;
}

interface EntityBase {
  id: EntityId;
  name: string;
  location: Location;
  notes: Notes;
  controller: Controller;
  pins: string[];
  templateId?: string;
  templateVersion?: number;
}

export type Entity =
  | (EntityBase & { kind: "pc" | "npc" | "creature"; fields: CreatureFields; persona?: string })
  | (EntityBase & { kind: "item"; fields: ItemFields })
  | (EntityBase & { kind: "feature"; fields: FeatureFields });

export type EntityKind = Entity["kind"];

export interface Encounter {
  mapId: MapId;
  round: number;
  order: EntityId[];
  turnIndex: number;
  turn: {
    actionsLeft: number;
    reactionAvailable: Record<string, boolean>;
    attacksThisTurn: number;
  };
}

export interface RngState {
  algo: "pcg32";
  state: string;
  inc: string;
}

export interface WorldState {
  version: number;
  campaignId: string;
  name: string;
  schemaVersion: number;
  rng: RngState;
  maps: Record<string, MapNode>;
  entities: Record<string, Entity>;
  encounter: Encounter | null;
}

export interface Patch {
  op: "set" | "delete";
  path: (string | number)[];
  value?: unknown;
}

export type RejectReason =
  | "schema"
  | "notYourTurn"
  | "noActions"
  | "outOfReach"
  | "illegalMove"
  | "unknownRef"
  | "mapCycle"
  | "staleVersion"
  | "pinnedByPlayer"
  | "useEngineAction"
  | "requiresOverride"
  | "invariant"
  | "backupFailed";

export type PolicyDecision = "allow" | "requireOverride" | { deny: RejectReason };

export interface StoredCommand {
  cmdId: CmdId;
  type: string;
  payload: unknown;
  visibility: Visibility;
}

/** One applied event. Perceivers are also rows in `event_perceivers`. */
export interface GameEvent {
  seq: number;
  campaignId: string;
  ts: string;
  source: Source;
  actor: Actor;
  authority: Authority;
  command: StoredCommand;
  patches: Patch[];
  inversePatches: Patch[];
  causedBy?: number;
  dice: null;
  perceivers: EntityId[];
}

export interface CommandEnvelope {
  cmdId: CmdId;
  source: Source;
  actor: Actor;
  command: Command;
  visibility: Visibility;
  expectedVersion?: number;
}

export type Command =
  | { kind: "say"; speaker: EntityId | "gm"; text: string }
  | { kind: "narrate"; text: string }
  | { kind: "createMap"; parentId: MapId; name: string; mapKind: MapKind; grid?: Grid }
  | { kind: "editMap"; mapId: MapId; patch: Patch[] }
  | { kind: "moveMap"; mapId: MapId; newParent: MapId }
  | {
      kind: "spawnEntity";
      from: { templateId: string } | { freeform: FreeformEntity };
      at: Location;
      name?: string;
    }
  | { kind: "removeEntity"; id: EntityId }
  | { kind: "moveEntity"; id: EntityId; to: Location }
  | { kind: "editNotes"; id: EntityId | MapId; which: "public" | "gm" | "persona"; text: string }
  | { kind: "setField"; id: EntityId; path: string; value: unknown; reason?: string }
  | { kind: "killEntity"; id: EntityId }
  | { kind: "override"; inner: Command; pin?: boolean }
  | { kind: "pin"; id: EntityId; path: string }
  | { kind: "unpin"; id: EntityId; path: string }
  | { kind: "undo" }
  | { kind: "rewind"; toSeq: number };

/** Spawn input. `id` and `pins` are assigned by execute. Omit is distributive so kind still narrows. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type FreeformEntity = DistributiveOmit<Entity, "id" | "pins">;

export type RewindDirective = { type: "undo" } | { type: "rewind"; toSeq: number };

export type CommandResult =
  | {
      ok: true;
      events: GameEvent[];
      state: WorldState;
      warnings: string[];
      /** Set for undo/rewind. The store deletes rows; core does not append events. */
      directive?: RewindDirective;
    }
  | { ok: false; reason: RejectReason; detail: string };

export const WORLD_MAP_ID = "world";
export const SCHEMA_VERSION = 1;
export const INITIAL_RNG: RngState = { algo: "pcg32", state: "0", inc: "1" };

export const CONDITION_SLUGS = [
  "off-guard",
  "prone",
  "frightened",
  "dying",
  "wounded",
  "doomed",
  "unconscious",
  "dead",
] as const;

export const MAP_KINDS = ["region", "settlement", "site", "room", "battlemap"] as const;
export const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"] as const;
