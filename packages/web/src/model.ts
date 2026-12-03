export type EntityId = string;

export type WireEvent = {
  seq: number;
  source: string;
  actor: { kind: string; pcId?: string; role?: string };
  authority: string;
  command: { type: string; payload: unknown; cmdId?: string };
  patches: { op: string; path: (string | number)[]; value?: unknown }[];
  inversePatches: { op: string; path: (string | number)[]; value?: unknown }[];
  causedBy?: number;
  dice: RollWire[] | null;
};

export type RollWire = {
  formula: string;
  faces: number[];
  modifiers: { slug: string; value: number; source?: string }[];
  total: number;
  dc?: number;
  degree?: string;
  label?: string;
};

export type LegalCommand = {
  kind: "startActivity";
  activity: string;
  label: string;
  actor: string;
  targetSets: string[][];
  params?: Record<string, unknown>[];
  cost?: { actions: number } | { reaction: true } | { free: true };
  needs?: "square";
  reason?: string;
};

export type EffectiveStat = {
  stat: string;
  base: number;
  value: number;
  applied: { slug: string; type: string; value: number; from: string }[];
  ignored: { slug: string; from: string; why: string }[];
};

export type CreatureFields = {
  ac: number;
  hp: { current: number; temp: number; max: number };
  actions?: { left: number; reaction: boolean };
  attributes?: Record<string, number | boolean>;
  effects?: {
    id: string;
    slug: string;
    value?: number;
    hooks?: { kind: string; iwr?: string; type?: string; value?: number; exceptions?: string[] }[];
  }[];
  strikes?: { id: string; name: string; kind: string }[];
  shield?: { hardness: number; hp: { current: number; max: number }; bt?: number; name?: string };
  side?: string;
  [key: string]: unknown;
};

export type LinkFailure = {
  attempt: number;
  kind: string;
};

export type LinkReview = {
  reason: string;
  model?: string;
  attempt?: number;
  fallback?: true;
  flag?: "noCandidate";
  failures?: LinkFailure[];
};

export type DetailReview = {
  reason: string;
  model?: string;
  attempt?: number;
  flag?: "nameCollision";
  skipped?: ("name" | "description")[];
  failures?: LinkFailure[];
};

export type WorldLink = {
  id: string;
  sourceId: string;
  type: string;
  targetId: string;
  reason: string;
  fallback?: true;
  model?: string;
  attempt?: number;
  failures?: LinkFailure[];
};

export type FeatureAttribute = {
  id: string;
  name: string;
  value: string;
  tags: string[];
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  pinned?: true;
};

export type Entity = {
  id: string;
  name: string;
  kind: string;
  location: { kind: "map"; mapId: string; at?: { x: number; y: number } } | { kind: "carried"; by: string };
  notes: { public: string; gm: string };
  persona?: string;
  prompt?: string;
  description?: string;
  generationTags?: string[];
  visibility?: "all" | "gm";
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  pendingGenerators?: Record<string, unknown>[];
  unplaced?: boolean;
  looseTags?: string[];
  /** Set when the GM types the name (`editMap`) or pins `name`. Linking prompts include it. */
  nameFromGm?: true;
  /** Set when the GM types the description. The detail pass does not extend it. */
  descriptionFromGm?: true;
  linkReview?: LinkReview;
  detailReview?: DetailReview;
  features?: FeatureAttribute[];
  pins: string[];
  controller: { kind: string; playerId?: string };
  fields: CreatureFields;
};

export type MapNode = {
  id: string;
  parentMapId: string | null;
  /** Sibling order. Set by create and move. Absent sorts as 0. */
  linkSeq?: number;
  name: string;
  kind: string;
  prompt?: string;
  description?: string;
  generationTags?: string[];
  visibility?: "all" | "gm";
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  pendingGenerators?: Record<string, unknown>[];
  unplaced?: boolean;
  looseTags?: string[];
  /** Set when the GM types the name. Linking prompts include it. Generated names stay omitted. */
  nameFromGm?: true;
  /** Set when the GM types the description. The detail pass does not extend it. */
  descriptionFromGm?: true;
  linkReview?: LinkReview;
  detailReview?: DetailReview;
  features?: FeatureAttribute[];
  grid?: { cols: number; rows: number; squareFt: number; blocked: { x: number; y: number }[] };
  background?: { asset: string };
  notes: { public: string; gm: string };
  effects: { id: string; slug: string }[];
};

export type WorldState = {
  version: number;
  campaignId: string;
  name: string;
  /** Campaign root. Maps do not store this. */
  worldMapId: string;
  maps: Record<string, MapNode>;
  entities: Record<string, Entity>;
  links?: WorldLink[];
  encounter: { mapId: string; round: number; order: string[]; turnIndex: number } | null;
  pending: {
    queue: { activityId: string; step: { kind: string }; id: string }[];
    paused?: {
      activityId: string;
      stepId: string;
      decision: {
        id: string;
        prompt: string;
        rulesText?: string;
        options?: { id: string; label: string }[];
      };
    };
  } | null;
};

export type CampaignInfo = { id: string; name: string; path?: string };

export type Toast = { id: string; text: string; bad?: boolean };

export type Drawer = "log" | "maps" | "spawn" | "legal" | "settings" | null;

export type Armed =
  | { kind: string; actor: string; square: true }
  | { kind: "strike"; actor: string; weapon?: string; target?: string }
  | { kind: "move"; actor: string }
  | null;
