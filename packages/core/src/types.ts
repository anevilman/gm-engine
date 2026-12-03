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
export type Authority = "ai" | "engine" | "player" | "gm" | "override";

/** AI roles. `assistant` is the table assistant. `npc:<id>` voices that NPC. */
export type AiRole = "assistant" | `npc:${string}`;

export type Actor =
  | { kind: "gm" }
  | { kind: "player"; pcId: EntityId }
  | { kind: "ai"; role: AiRole }
  | { kind: "engine" };

/**
 * An accepted proposal runs as the GM. `causedBy` is the seq of the `propose` event.
 * `acceptProposal` (M16) builds this envelope; the shape is accepted now.
 */
export interface ProposalAcceptance {
  actor: { kind: "gm" };
  causedBy: number;
}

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

export interface MapBackground {
  /** Bundled or served asset path, e.g. `/assets/placeholder-battlemap-cellar.jpg`. */
  asset: string;
}

/** Narrative visibility. Generated places start `"gm"` until `reveal`. */
export type RecordVisibility = "all" | "gm";

/** A `ref` run stored on the result that asked for it. */
export interface GenerationRef {
  kind: "map" | "entity";
  tags: string[];
  id: string | null;
}

/** Quota, unique, or attach failure the runner could not satisfy. */
export interface GenerationFlag {
  code: string;
  generatorId: string;
  detail: string;
}

/** One failed linking try. `attempt` is the pass try (1 or 2). */
export interface LinkFailure {
  attempt: number;
  /** `timeout`, `empty`, `invalid`, `transport`, or `candidate`. */
  kind: string;
}

/** One failed detail try. `attempt` is the pass try (1 or 2). */
export interface DetailFailure {
  attempt: number;
  /** `timeout`, `empty`, `invalid`, `transport`, `lint`, `name`, or `collision`. */
  kind: string;
}

/** Why a detail-pass write landed, for Prep review. */
export interface DetailReview {
  reason: string;
  /** Model id reported by the port. Absent on a skip or a total failure. */
  model?: string;
  /** Pass attempt that was accepted, or the last attempt. */
  attempt?: number;
  /** The invented name collided. The name stays blank. */
  flag?: "nameCollision";
  /** GM-written or pinned fields the pass did not change. */
  skipped?: ("name" | "description")[];
  /** Every failed pass try, kept after a later try succeeds. */
  failures?: DetailFailure[];
}

/** Why a linking decision landed, for Prep review. */
export interface LinkReview {
  reason: string;
  /** Model id reported by the port. */
  model?: string;
  /** Pass attempt that was accepted, or the last failed attempt before a fallback. */
  attempt?: number;
  /** Seeded random candidate after the model tries failed. */
  fallback?: true;
  /** No placed map matched. The item stays loose. */
  flag?: "noCandidate";
  /** Every failed pass try, kept after a later try or a fallback succeeds. */
  failures?: LinkFailure[];
}

/** A logged relationship. A map's parent is `parentMapId`. An entity's place is `location`. */
export interface WorldLink {
  id: string;
  sourceId: EntityId;
  type: string;
  targetId: string;
  reason: string;
  fallback?: true;
  model?: string;
  attempt?: number;
  /** Failed pass tries for this decision. */
  failures?: LinkFailure[];
}

export interface MapNode {
  id: MapId;
  /** Set only by createMap and moveMap. Null on the campaign root and on loose maps. */
  parentMapId: MapId | null;
  /**
   * Order key for the projection's children list. Set only by createMap and moveMap.
   * The children list itself is not stored.
   */
  linkSeq?: number;
  name: string;
  /** GM-only guidance kept after generation. */
  prompt?: string;
  description?: string;
  /** Generation keywords. Not PF2e traits. Rules hooks never match this field. */
  generationTags?: string[];
  visibility?: RecordVisibility;
  /** Generator that placed this map. */
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  /** Deferred run objects waiting for M14. They are recorded and do not fire. */
  pendingGenerators?: Record<string, unknown>[];
  /** `ref` results. `id` is null when nothing matched. */
  generationRefs?: GenerationRef[];
  /** Loose output. A map also has `parentMapId: null`. */
  unplaced?: boolean;
  /**
   * Tags from `as loose[tags]`. Absent means any placed map.
   * The linking pass reads this; rules hooks do not.
   */
  looseTags?: string[];
  /**
   * The GM typed this name (`editMap` of `name`). Generators never set it.
   * Linking prompts include `name` only when this is set, or when an entity pin covers `name`.
   */
  nameFromGm?: true;
  /**
   * The GM typed this description (`editMap` of `description`).
   * The detail pass does not rewrite or extend it.
   */
  descriptionFromGm?: true;
  /** Placement decision from the linking pass. `flag: "noCandidate"` leaves the map loose. */
  linkReview?: LinkReview;
  /** Narrative fill from the detail pass. */
  detailReview?: DetailReview;
  /** Rolled or GM-written details. Absent when the map has none. */
  features?: FeatureAttribute[];
  kind: MapKind;
  grid?: Grid;
  /** Optional battlemap art, stretched under the grid. */
  background?: MapBackground;
  notes: Notes;
  /** Effects on the map itself, including the World root. Old states normalize to []. */
  effects: EffectInstance[];
}

export type Location =
  | { kind: "map"; mapId: MapId; at?: Square }
  | { kind: "carried"; by: EntityId };

export type Size = "tiny" | "sm" | "med" | "lg" | "huge" | "grg";

export type Degree = "critFailure" | "failure" | "success" | "critSuccess";

export type ModifierType = "status" | "circumstance" | "item" | "proficiency" | "untyped";

export type Selector =
  | "all-checks"
  | "all-dcs"
  | "ac"
  | "attack-roll"
  | "perception"
  | "fortitude"
  | "reflex"
  | "will"
  | "saving-throw"
  | `skill:${string}`
  | "damage"
  | "speed";

export interface ModifierDef {
  slug: string;
  type: ModifierType;
  selector: Selector;
  value:
    | number
    | "$value"
    | "-$value"
    | { attr: string; neg?: boolean }
    | { field: string; mul?: number }
    | { derived: string; mul?: number };
}

/** Resolved modifier stored on a RollRecord. */
export interface Modifier {
  slug: string;
  type: ModifierType;
  selector: Selector;
  value: number;
  source: string;
}

export type Duration =
  | { kind: "unlimited" }
  | { kind: "rounds"; n: number; endsAt: "turnStart" | "turnEnd"; of: EntityId }
  | { kind: "untilTurnStart" | "untilTurnEnd"; of: EntityId };

/**
 * Closed step vocabulary (PLAN §7.10 rule 2, §7.13). A new kind needs two real
 * uses in content; otherwise use a decision pause.
 */
export const STEP_KINDS = [
  "spendActions",
  "attackRoll",
  "savingThrow",
  "rollInitiative",
  "rollDamage",
  "applyImmunity",
  "applyWeakness",
  "applyResistance",
  "applyShieldBlock",
  "applyDamage",
  "heal",
  "addEffect",
  "removeEffect",
  "adjustEffect",
  "adjustActivity",
  "startActivity",
  "setAttribute",
  "adjustAttribute",
  "startDying",
  "knockOut",
  "die",
  "leaveInitiative",
  "turnStart",
  "turnEnd",
  "expireEffects",
  "resetActions",
  "countAttack",
  "spendAmmo",
  "reaction",
  "needsDecision",
  "move",
  "setEncounter",
  "rollTable",
  "generate",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export const ACTIVITY_KINDS = [
  "strike",
  "power-attack",
  "raise-a-shield",
  "start-turn",
  "end-turn",
  "stride",
  "step",
  "crawl",
  "stand",
  "drop-prone",
  "recovery-check",
  "goblin-scuttle",
  "resolve-damage",
  "generate",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

type MissingActivityKind = Exclude<ActivityKind, (typeof ACTIVITY_KINDS)[number]>;
type ExtraActivityKind = Exclude<(typeof ACTIVITY_KINDS)[number], ActivityKind>;
type _ActivityKindsExact = (MissingActivityKind | ExtraActivityKind) extends never ? true : never;
const _activityKindsExact: _ActivityKindsExact = true;
void _activityKindsExact;

export type ActivityStatus = "running" | "waiting" | "paused";

export type ActivityCost = { actions: number } | { reaction: true } | { free: true };

/**
 * Closed placeholder set. Resolved by code, never evaluated as expressions:
 *   $value              carrying effect's numeric value
 *   -$value             negated $value
 *   $casterSpellDC      effective(actor, "dc:spell")
 *   $target             step target entity id
 *   $self               hook-bearing entity id
 *   $actor              action actor entity id
 *   $remaining          applyDamage amount after hardness (reaction use)
 *   $damageType         current applyDamage type
 *   {attr}              creature attribute at fields.attributes.<slug>
 *   {param}             one param copied from the step being resolved
 */
export type Placeholder =
  | "$value"
  | "-$value"
  | "$casterSpellDC"
  | "$target"
  | "$self"
  | "$actor"
  | "$remaining"
  | "$damageType"
  | "$activity"
  | "$parent"
  | "{attr}"
  | "{param}";

export interface HookWhen {
  self?: "actor" | "target";
  /** Exact type, or "physical" (bludgeoning/piercing/slashing). */
  damageType?: string;
  /** Step param trait or, for `activityTraits`, an activity trait. Not a generation tag. */
  trait?: string;
  /** Step/activity traits do not include this slug. */
  withoutTrait?: string;
  degree?: Degree[];
  attr?: { slug: string; gt?: number; eq?: number | boolean; present?: boolean };
  /**
   * Numeric/flag path on the self entity (default actor), e.g. `fields.attacksThisTurn`.
   * `gtPath` / `ltePath` compare this path to another path on the same entity.
   * A missing or non-numeric `gtPath` target passes. A missing or non-numeric `ltePath` target fails.
   */
  field?: { path: string; gt?: number; eq?: number | boolean; present?: boolean; gtPath?: string; ltePath?: string };
  /** Every entry matches, same shape as `field`. */
  fields?: { path: string; gt?: number; eq?: number | boolean; present?: boolean; gtPath?: string; ltePath?: string }[];
  /** Effect slug on the hook bearer (creature, item, feature, or map). `present` defaults to true. */
  effect?: { slug: string; present?: boolean };
  /** Step param by name. `present: false` is absent (also false, 0, or null). `ne` is not-equal. */
  param?: { name: string; gt?: number; eq?: number | boolean; ne?: number | boolean | string; present?: boolean };
  /** Every entry matches, same shape as `param`. */
  params?: { name: string; gt?: number; eq?: number | boolean; ne?: number | boolean | string; present?: boolean }[];
  /** Distinct living sides remaining in the encounter. No `side` is its own side. */
  encounterSides?: { lte?: number; eq?: number };
  /** Mover must be another creature with this trait and the same `side`. */
  allyTrait?: string;
  /** Mover and bearer are on the same grid, more than 0 ft and at most 5 ft apart. */
  adjacent?: boolean;
  /**
   * Activity named by a `startActivity` step (`params.kind`) has every listed trait.
   * Matches only that step kind.
   */
  activityTraits?: string[];
  /** Activity kind is not one of these. Matches only a `startActivity` step. */
  notActivityKinds?: string[];
}

export type BeforeOp =
  | { op: "rollTwice"; keep: "higher" | "lower"; tag: "fortune" | "misfortune" }
  | { op: "reduceDamage"; by: number | "$value"; type?: string }
  | { op: "forbid"; reason: string }
  | { op: "replaceStep"; step: StepAtom };

/**
 * Who a hook applies to, relative to its bearer. Absent means `"self"` so
 * existing content (no reach field) behaves as before M3.1.
 *   self     bearer is the involved entity
 *   carrier  bearer is carried by the involved entity (not the bearer itself)
 *   map      bearer's map, or a map bearer and its descendant maps
 *   aura     same resolved map as the bearer; radius is future work
 */
export type HookReach = "self" | "carrier" | "map" | "aura";

export const HOOK_KINDS = ["modifier", "before", "after", "timing", "reaction", "iwr", "tag"] as const;
export type HookKind = (typeof HOOK_KINDS)[number];

export const BEFORE_OP_KINDS = ["rollTwice", "reduceDamage", "forbid", "replaceStep"] as const;
export type BeforeOpKind = (typeof BEFORE_OP_KINDS)[number];

type HookReachField = { reach?: HookReach };

export type Hook =
  | ({ kind: "modifier"; on?: StepKind; mod: ModifierDef; when?: HookWhen } & HookReachField)
  | ({ kind: "before"; on: StepKind; when?: HookWhen; op: BeforeOp } & HookReachField)
  | ({ kind: "after"; on: StepKind; when?: HookWhen; push: StepAtom[] } & HookReachField)
  | ({ kind: "timing"; at: "turnStart" | "turnEnd" | "expire"; when?: HookWhen; push: StepAtom[] } & HookReachField)
  | ({
      kind: "reaction";
      on: StepKind;
      when?: HookWhen;
      offer: StepAtom[];
      label: string;
      /** Decision-card text. Copied onto the pause. Absent means no rules text. */
      rulesText?: string;
    } & HookReachField)
  | ({
      kind: "iwr";
      iwr: "immunity" | "weakness" | "resistance";
      type: string;
      value?: number;
      exceptions?: string[];
      when?: HookWhen;
    } & HookReachField)
  | ({
      /** Derived participation flag. Active while `when` matches. Not stored on the creature. */
      kind: "tag";
      tag: string;
      when?: HookWhen;
    } & HookReachField);

/** A Step without runner bookkeeping. Optional `as` names the output field. */
export interface StepAtom {
  kind: StepKind;
  params: Record<string, unknown>;
  as?: string;
}

export type StepTemplate = StepAtom;

/**
 * Step object returned by builders and stored on the queue as `entry.step`.
 * Runner bookkeeping (id, depth, activityId) lives on the queue entry.
 */
export interface Step {
  kind: StepKind;
  params: Record<string, unknown>;
  as?: string;
}

export interface DecisionOption {
  id: string;
  label: string;
  steps: Step[];
}

export interface DecisionRequest {
  id: string;
  prompt: string;
  rulesText?: string;
  context: unknown;
  allowed: StepKind[];
  options?: DecisionOption[];
  bounds?: Record<string, unknown>;
  decider: { kind: "controller"; entity: EntityId } | { kind: "gm" };
}

/** One queued step. `id` is assigned by the runner for reaction answering. */
export interface QueueEntry {
  activityId: EntityId;
  step: Step;
  depth: number;
  id: string;
}

/**
 * Shared per-campaign step queue (PLAN §7.13). `null` means idle.
 * Front of `queue` is next. `paused` is the decision for the front entry.
 */
export interface CampaignPending {
  queue: QueueEntry[];
  paused?: { activityId: EntityId; stepId: string; decision: DecisionRequest };
  /** Step ids whose handler already ran (reaction pause after the roll). */
  resolvedStepIds?: string[];
  /** Step ids whose reaction prompt was already answered this tree. */
  answeredStepIds?: string[];
  /** Effect ids whose reaction was used or declined on the current step. */
  consumedReactionEffects?: string[];
  /** Preferred effect-id order when two reactions conflict. */
  reactionOrder?: string[];
}

export type PendingAction = CampaignPending;

export type EffectKind = "spell" | "feat" | "stance" | "rune" | "item" | "other";

export interface EffectInstance {
  id: string;
  slug: string;
  kind: EffectKind;
  value?: number;
  source?: { entity?: EntityId; rootSeq?: number };
  duration: Duration;
  hooks: Hook[];
  templateRef?: { templateId: string; templateVersion: number };
}

/** Where a modifier came from when the bearer is not the entity's own self-reach effect. */
export interface ModifierSource {
  kind: "item" | "feature" | "creature" | "map" | "aura";
  id: string;
  name: string;
}

export interface AppliedModifier {
  slug: string;
  type: ModifierType;
  value: number;
  from: string;
  source?: ModifierSource;
}

export interface EffectiveStat {
  stat: string;
  base: number;
  value: number;
  applied: AppliedModifier[];
  ignored: (AppliedModifier & { why: "stacking" })[];
}

export interface RollRecord {
  formula: string;
  faces: number[];
  modifiers: Modifier[];
  total: number;
  dc?: number;
  degree?: Degree;
  label?: string;
}

export interface SkippedWrite {
  path: string;
  reason: "pinned";
  note: string;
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

/**
 * Interim action economy (M3). M5 moves this onto the encounter turn.
 * Absent means `{ left: 3, reaction: true }`.
 */
export interface CreatureActions {
  left: number;
  reaction: boolean;
}

export interface SpellcastingFields {
  attack: number;
  dc: number;
}

export interface ShieldFields {
  hardness: number;
  hp: { current: number; max: number };
  /** Broken Threshold. Absent means the item has no Broken condition from HP alone. */
  bt?: number;
  /** Display name for logs. Absent means a generic shield. */
  name?: string;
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
  strikes: StrikeTemplate[];
  effects: EffectInstance[];
  /** PF2e conditions live here as numbers (valued) or true (flags). */
  attributes?: Record<string, number | boolean>;
  gold?: number;
  inventory?: unknown;
  rest?: unknown;
  actions?: CreatureActions;
  spellcasting?: SpellcastingFields;
  shield?: ShieldFields;
  /** Same string means allies. Absent means not an ally of anyone. */
  side?: string;
  /** Consumable counts keyed by ammo slug, e.g. `{ arrows: 10 }`. */
  ammo?: Record<string, number>;
  /** Stat name rolled for initiative. Absent means perception. */
  initiative?: string;
  /** Strikes with the attack trait already made this turn. Reset by start-turn. */
  attacksThisTurn?: number;
}

export interface StrikeTemplate {
  id: string;
  name: string;
  kind: "melee" | "ranged";
  attackBonus: number;
  damage: { dice: string; type: string }[];
  traits: string[];
  rangeIncrement?: number;
  /** Ammo slug spent by each Strike with this weapon. */
  ammo?: string;
}

export interface ItemFields {
  bulk?: number;
  quantity: number;
  value?: { gp: number };
  strikeId?: string;
  effects: EffectInstance[];
}

export interface FeatureFields {
  blocksMovement: boolean;
  effects: EffectInstance[];
}

/**
 * One rolled or GM-written detail on a map or entity.
 * This is not a PF2e condition. Those stay at `fields.attributes`.
 * `id` is `fea_<n>`, assigned when the feature is created.
 * `value` is one string. Several values of one feature are several objects with the same `name`.
 */
export interface FeatureAttribute {
  id: string;
  name: string;
  value: string;
  tags: string[];
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  /** On the feature itself. A GM edit of `value` sets it. A host reroll keeps these. */
  pinned?: true;
}

interface EntityBase {
  id: EntityId;
  name: string;
  /** GM-only guidance kept after generation. */
  prompt?: string;
  description?: string;
  /** Generation keywords. Not PF2e traits. Rules hooks never match this field. */
  generationTags?: string[];
  /** Generated entities start `"gm"` until `reveal`. */
  visibility?: RecordVisibility;
  sourceGeneratorId?: string;
  sourceEntryIndex?: number;
  pendingGenerators?: Record<string, unknown>[];
  generationRefs?: GenerationRef[];
  /** Loose output. The entity still has a location so the schema can store it. */
  unplaced?: boolean;
  /** Tags from `as loose[tags]`. Absent means any placed map. */
  looseTags?: string[];
  /**
   * The GM typed this name. Generators never set it.
   * A pin on path `name` is the same signal for prompts.
   */
  nameFromGm?: true;
  /** The GM typed this description. The detail pass does not rewrite or extend it. */
  descriptionFromGm?: true;
  /** Placement decision from the linking pass. */
  linkReview?: LinkReview;
  /** Narrative fill from the detail pass. */
  detailReview?: DetailReview;
  /** Rolled or GM-written details. Absent when the entity has none. Not `fields.attributes`. */
  features?: FeatureAttribute[];
  location: Location;
  notes: Notes;
  controller: Controller;
  pins: string[];
  templateId?: string;
  templateVersion?: number;
}

/**
 * Short-lived activity entity (PLAN §7.13). Named step outputs live as extra
 * keys on `fields` (`attackRoll`, `rollDamage`, `as` names, …).
 */
export interface ActivityFields {
  kind: ActivityKind | "command" | string;
  command?: string;
  actor: EntityId;
  targets: EntityId[];
  parent?: EntityId;
  step: number;
  done: boolean;
  cancelled: boolean;
  status: ActivityStatus;
  rootSeq: number;
  /** Steps executed in this top-level tree (root counts children). */
  stepsRun?: number;
  [outputName: string]: unknown;
}

export type Entity =
  | (EntityBase & { kind: "pc" | "npc" | "creature"; fields: CreatureFields; persona?: string })
  | (EntityBase & { kind: "item"; fields: ItemFields })
  | (EntityBase & { kind: "feature"; fields: FeatureFields })
  | (EntityBase & { kind: "activity"; fields: ActivityFields });

export type EntityKind = Entity["kind"];

export type CreatureEntity = Extract<Entity, { kind: "pc" | "npc" | "creature" }>;
export type ActivityEntity = Extract<Entity, { kind: "activity" }>;

export interface Encounter {
  mapId: MapId;
  round: number;
  order: EntityId[];
  turnIndex: number;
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
  /** Authoritative campaign root. Maps do not store this, and it is not found by tag. */
  worldMapId: MapId;
  rng: RngState;
  maps: Record<string, MapNode>;
  entities: Record<string, Entity>;
  encounter: Encounter | null;
  /** Shared queue. `null` when idle. Shape: `{ queue, paused? }` plus reaction bookkeeping. */
  pending: CampaignPending | null;
  /** Quota and unique flags from generator runs. Empty when nothing was flagged. */
  generationFlags: GenerationFlag[];
  /** Relationship links. Empty until `addLink`. Placement does not add a row. */
  links: WorldLink[];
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
  | "notPermitted"
  | "invariant"
  | "backupFailed"
  | "actionPending"
  | "noPendingAction"
  | "badDecision"
  | "depthLimit";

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
  dice: RollRecord[] | null;
  perceivers: EntityId[];
}

export interface CommandEnvelope {
  cmdId: CmdId;
  source: Source;
  actor: Actor;
  command: Command;
  visibility: Visibility;
  expectedVersion?: number;
  /**
   * Seq of the proposal event when this command carries out an acceptance.
   * The actor on that run is `{ kind: "gm" }`. See `ProposalAcceptance`.
   */
  causedBy?: number;
}

export type AddEffectSpec =
  | Omit<EffectInstance, "id">
  | { slug: string; value?: number }
  | { templateId: string; value?: number };

export type Command =
  | { kind: "say"; speaker: EntityId | "gm"; text: string }
  | { kind: "narrate"; text: string }
  | { kind: "roll"; formula: string; label?: string; visibility?: "all" | "gm" }
  | { kind: "rollCheck"; entity: EntityId; stat: string; dc?: number; label?: string }
  | {
      kind: "createMap";
      /** Omitted for a loose map (no parent). Does not change `worldMapId`. */
      parentMapId?: MapId;
      name: string;
      mapKind: MapKind;
      grid?: Grid;
      background?: MapBackground;
      prompt?: string;
      description?: string;
      generationTags?: string[];
      visibility?: RecordVisibility;
      /** Forces `visibility: "gm"` until `reveal`. */
      generated?: boolean;
    }
  | { kind: "editMap"; mapId: MapId; patch: Patch[] }
  | {
      kind: "moveMap";
      mapId: MapId;
      newParent: MapId;
      reason?: string;
      model?: string;
      attempt?: number;
      fallback?: boolean;
      failures?: LinkFailure[];
    }
  | { kind: "setWorldMap"; mapId: MapId }
  | {
      kind: "spawnEntity";
      from: { templateId: string } | { freeform: FreeformEntity };
      at: Location;
      name?: string;
      side?: string;
      prompt?: string;
      description?: string;
      generationTags?: string[];
      visibility?: RecordVisibility;
      /** Forces `visibility: "gm"` until `reveal`. */
      generated?: boolean;
    }
  | { kind: "removeEntity"; id: EntityId }
  | { kind: "moveEntity"; id: EntityId; to: Location }
  | { kind: "editNotes"; id: EntityId | MapId; which: "public" | "gm" | "persona"; text: string }
  | { kind: "setField"; id: EntityId; path: string; value: unknown; reason?: string }
  | { kind: "killEntity"; id: EntityId }
  | { kind: "addEffect"; target: EntityId | MapId; effect: AddEffectSpec }
  | { kind: "removeEffect"; target: EntityId | MapId; effectId: string }
  | { kind: "startActivity"; activity: ActivityKind | string; actor: EntityId; targets: EntityId[]; params?: Record<string, unknown> }
  | {
      kind: "damage";
      target: EntityId;
      formula?: string;
      amount?: number;
      type: string;
      nonlethal?: boolean;
    }
  | {
      kind: "heal";
      target: EntityId;
      formula?: string;
      amount?: number;
    }
  | {
      kind: "resolveDecision";
      rootSeq?: number;
      decisionId?: string;
      answer: { optionId: string } | { steps: StepAtom[] };
    }
  | { kind: "cancelAction"; activityId?: EntityId; rootSeq?: number }
  | { kind: "override"; inner: Command; pin?: boolean }
  | { kind: "pin"; id: EntityId; path: string }
  | { kind: "unpin"; id: EntityId; path: string }
  | { kind: "reveal"; id: EntityId | MapId }
  | { kind: "undo" }
  | { kind: "rewind"; toSeq: number }
  | { kind: "startEncounter"; mapId: MapId; participants: EntityId[] }
  | { kind: "endEncounter" }
  | { kind: "propose"; items: Command[]; rationale: string; basisSeq: number }
  | { kind: "assistantNote"; text: string; refs?: string[] }
  | { kind: "runGenerator"; generatorId: string; parentMapId?: MapId }
  | { kind: "createWorld"; generatorId: string; seed?: string }
  | { kind: "linkWorld" }
  | {
      kind: "addLink";
      sourceId: EntityId;
      /**
       * Relationship type. Required unless `placement` is true.
       * `parent` is rejected: parentage is a map or entity id, not a link.
       */
      type?: string;
      targetId: string;
      reason: string;
      fallback?: boolean;
      model?: string;
      attempt?: number;
      failures?: LinkFailure[];
      /** When true, move the entity onto `targetId` (a map) and clear `unplaced`. Does not append a link. */
      placement?: boolean;
    }
  | {
      kind: "flagLink";
      id: EntityId | MapId;
      flag: "noCandidate";
      reason: string;
      model?: string;
      attempt?: number;
      failures?: LinkFailure[];
    }
  | { kind: "detailItem"; id: EntityId | MapId }
  | {
      kind: "fillDetails";
      id: EntityId | MapId;
      /** Trimmed, 1..60 characters. Omitted when the name is left unchanged. */
      name?: string;
      /** Full description, at most 800 characters. Omitted when description is left unchanged. */
      description?: string;
      reason: string;
      model?: string;
      attempt?: number;
      failures?: DetailFailure[];
      /** Set when the name stays blank after a uniqueness collision. */
      flag?: "nameCollision";
      /** GM-written or pinned fields this command did not change. */
      skipped?: ("name" | "description")[];
    }
  | { kind: "addFeature"; id: EntityId | MapId; name: string; value: string; tags?: string[] }
  | {
      kind: "editFeature";
      id: EntityId | MapId;
      featureId: string;
      name?: string;
      value?: string;
      tags?: string[];
    }
  | { kind: "removeFeature"; id: EntityId | MapId; featureId: string }
  | { kind: "pinFeature"; id: EntityId | MapId; featureId: string }
  | { kind: "rerollHost"; id: EntityId | MapId };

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
  | { ok: false; reason: RejectReason; detail: string; denial?: GameEvent };

/** Id of the map created with a new campaign. The root is `WorldState.worldMapId`, not this constant. */
export const WORLD_MAP_ID = "world";
export const SCHEMA_VERSION = 19;

/** Every `Command["kind"]`, in union order. A drift against the union is a type error. */
export const COMMAND_KINDS = [
  "say",
  "narrate",
  "roll",
  "rollCheck",
  "createMap",
  "editMap",
  "moveMap",
  "setWorldMap",
  "spawnEntity",
  "removeEntity",
  "moveEntity",
  "editNotes",
  "setField",
  "killEntity",
  "addEffect",
  "removeEffect",
  "startActivity",
  "damage",
  "heal",
  "resolveDecision",
  "cancelAction",
  "override",
  "pin",
  "unpin",
  "reveal",
  "undo",
  "rewind",
  "startEncounter",
  "endEncounter",
  "propose",
  "assistantNote",
  "runGenerator",
  "createWorld",
  "linkWorld",
  "addLink",
  "flagLink",
  "detailItem",
  "fillDetails",
  "addFeature",
  "editFeature",
  "removeFeature",
  "pinFeature",
  "rerollHost",
] as const satisfies readonly Command["kind"][];

type MissingCommandKind = Exclude<Command["kind"], (typeof COMMAND_KINDS)[number]>;
type ExtraCommandKind = Exclude<(typeof COMMAND_KINDS)[number], Command["kind"]>;
type _CommandKindsExact = (MissingCommandKind | ExtraCommandKind) extends never ? true : never;
const _commandKindsExact: _CommandKindsExact = true;
void _commandKindsExact;

export const PLACEHOLDER_NAMES = [
  "$value",
  "-$value",
  "$casterSpellDC",
  "$target",
  "$self",
  "$actor",
  "$remaining",
  "$damageType",
  "$activity",
  "$parent",
  "{attr}",
  "{param}",
] as const satisfies readonly Placeholder[];

type MissingPlaceholder = Exclude<Placeholder, (typeof PLACEHOLDER_NAMES)[number]>;
type ExtraPlaceholder = Exclude<(typeof PLACEHOLDER_NAMES)[number], Placeholder>;
type _PlaceholdersExact = (MissingPlaceholder | ExtraPlaceholder) extends never ? true : never;
const _placeholdersExact: _PlaceholdersExact = true;
void _placeholdersExact;
export const INITIAL_RNG: RngState = { algo: "pcg32", state: "0", inc: "1" };

export const MODIFIER_TYPES = ["status", "circumstance", "item", "proficiency", "untyped"] as const;

export const EFFECT_KINDS = ["spell", "feat", "stance", "rune", "item", "other"] as const;

export const MAP_KINDS = ["region", "settlement", "site", "room", "battlemap"] as const;
export const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"] as const;

export const STANDARD_STATS = ["ac", "perception", "fortitude", "reflex", "will", "speed"] as const;

export const PHYSICAL_DAMAGE_TYPES = ["bludgeoning", "piercing", "slashing"] as const;
