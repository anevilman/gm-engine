import { isCreature } from "../location.ts";
import type { CreatureEntity, Hp, SkippedWrite, WorldState } from "../types.ts";
import type { DraftWriter } from "../draft.ts";

export interface DamageOpts {
  amount: number;
  type?: string;
  nonlethal?: boolean;
  crit?: boolean;
}

export interface DamageResult {
  target: string;
  amount: number;
  type?: string;
  nonlethal: boolean;
  crit: boolean;
  hp: Hp;
  wrote: boolean;
  skipped: SkippedWrite[];
  /** True when this damage should fire a 0-HP consequence. */
  reducedToZero: boolean;
}

function creature(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

/** Temp HP first, floor current at 0. Does not write. */
export function computeHpAfterDamage(hp: Hp, amount: number): {
  hp: Hp;
  reducedHp: boolean;
  alreadyAtZeroHit: boolean;
} {
  const dmg = Math.max(0, amount);
  let temp = hp.temp;
  let remaining = dmg;
  if (temp > 0 && remaining > 0) {
    const used = Math.min(temp, remaining);
    temp -= used;
    remaining -= used;
  }
  const alreadyAtZeroHit = hp.current === 0 && dmg >= 1;
  let current = hp.current;
  let reducedHp = false;
  if (remaining > 0) {
    const next = Math.max(0, current - remaining);
    reducedHp = next < current;
    current = next;
  }
  return {
    hp: { current, temp, max: hp.max },
    reducedHp,
    alreadyAtZeroHit,
  };
}

/**
 * Apply damage through `engineSet`. HP pinned → write skipped with a note, and
 * `reducedToZero` is false (HP didn't drop). Called from tests in M2; M3's
 * applyDamage step and M5's strike reuse this.
 */
export function applyDamage(writer: DraftWriter, target: string, opts: DamageOpts): DamageResult | { ok: false; detail: string } {
  const entity = creature(writer.working, target);
  if (!entity) {
    return { ok: false, detail: `unknown creature ${target}` };
  }
  const amount = opts.amount;
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, detail: "damage amount must be a non-negative number" };
  }
  const computed = computeHpAfterDamage(entity.fields.hp, amount);
  const wrote = writer.engineSet(
    target,
    "fields.hp",
    computed.hp,
    `hp pinned, ${amount} damage not applied`,
  );
  const reducedToZero = wrote && ((computed.reducedHp && computed.hp.current === 0) || computed.alreadyAtZeroHit);
  const result: DamageResult = {
    target,
    amount,
    nonlethal: opts.nonlethal === true,
    crit: opts.crit === true,
    hp: wrote ? computed.hp : entity.fields.hp,
    wrote,
    skipped: writer.skipped.filter((item) => item.path === "fields.hp" || item.path.startsWith("fields.hp.")),
    reducedToZero,
  };
  if (opts.type !== undefined) {
    result.type = opts.type;
  }
  return result;
}
