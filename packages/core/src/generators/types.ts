/** Licensing tag required on every generator table. */
export const GENERATOR_LICENSES = ["ORC", "own", "user"] as const;
export type GeneratorLicense = (typeof GENERATOR_LICENSES)[number];

export interface TagQuery {
  kind: "map" | "entity";
  tags: string[];
}

/** A fixed integer or a dice formula (`1d4`, `1d3+2`). Exactly one field. */
export interface CountExpr {
  fixed?: number;
  formula?: string;
}

/**
 * One sub-generator run. Compact strings and the long form both normalize to this
 * shape. Absent fields are the defaults: attach child, not deferred, not unique.
 */
export interface RunSpec {
  deferred?: true;
  generator?: string;
  count?: CountExpr;
  each?: TagQuery;
  within?: TagQuery;
  chance?: number;
  pick?: string;
  ref?: TagQuery;
  unique?: "run" | "world";
  atMost?: CountExpr;
  atLeast?: CountExpr;
  /**
   * Omitted means child of the current result.
   * `unparented` is engine placement for a campaign root: no parent, and not loose.
   * Table text cannot spell it.
   */
  attach?: "loose" | "child" | "unparented" | { ancestor: string };
  /**
   * Present only with `attach: "loose"`. The linking pass offers placed maps
   * that carry any of these tags. Absent means any placed map.
   */
  looseTags?: string[];
}

/** Where a run places its output. Omitted on the object means child. */
export type AttachSpec = NonNullable<RunSpec["attach"]>;

export interface GeneratorEntry {
  weight?: number;
  range?: [number, number];
  output: "map" | "entity" | "attribute";
  /** Map kind or entity kind. Default map `site`, entity `npc`. Absent on an attribute. */
  kind?: string;
  tags: string[];
  name: string;
  description: string;
  prompt: string;
  /** One string. Present only when `output` is `attribute`. */
  value?: string;
  run: RunSpec[];
}

export interface GeneratorTable {
  id: string;
  /** Picker label. Absent means the id. */
  name?: string;
  license: GeneratorLicense;
  /** `weight` or `range`. A table is one or the other, never mixed. */
  mode: "weight" | "range";
  /**
   * When true, a roll that would add a second feature of the same name to the
   * same host is skipped. Absent means features of that name stack.
   * Only an attribute table may set this.
   */
  single?: true;
  /** Highest inclusive range end. Present for dice-range tables. */
  rangeFaces?: number;
  entries: GeneratorEntry[];
}

export interface GeneratorCatalog {
  readonly tables: ReadonlyMap<string, GeneratorTable>;
}

export interface GeneratorLoadError {
  ok: false;
  generatorId: string;
  line: number;
  detail: string;
  file?: string;
}

/** Nested generator calls stop at this depth. The root call is depth 0. */
export const GENERATOR_DEPTH_LIMIT = 8;

/**
 * How many extra rolls a quota or a unique constraint may take before the
 * runner flags the result and stops. The first roll is not one of these.
 */
export const QUOTA_REROLL_LIMIT = 8;
