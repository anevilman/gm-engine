import type { Session } from "../draft.ts";
import { isCreature, resolveMapId } from "../location.ts";
import {
  WORLD_MAP_ID,
  type Actor,
  type Authority,
  type CreatureEntity,
  type Degree,
  type Outcome,
  type PendingAction,
  type RejectReason,
  type RollRecord,
  type Source,
  type Step,
  type StepAtom,
  type StepKind,
  type WorldState,
} from "../types.ts";
import { degreeOf } from "./check.ts";
import { afterDamage, afterDeadAdded, afterDyingChanged, die, knockOut, startDying } from "./consequences.ts";
import { applyDamage as writeDamage, type DamageResult } from "./damage.ts";
import { parseFormula, rollTerms } from "./dice.ts";
import { effective } from "./effective.ts";
import { applyAddEffect, applyAdjustEffect, applyRemoveEffect, creatureActions } from "./effects.ts";
import {
  applyIwr,
  collectEffects,
  fieldsIwr,
  fortuneMode,
  involvedIds,
  iwrFromHook,
  matchingHooks,
  mergeIwr,
  type FortuneMode,
} from "./hooks.ts";
import { resolveParams, type PlaceholderCtx } from "./placeholders.ts";
import { int } from "./rng.ts";
import { catalogEffectSlugs } from "./test-content.ts";

export const MAX_STEPS_PER_ACTION = 200;
export const MAX_STEP_DEPTH = 16;

export type QueueHalt =
  | { ok: true; paused: boolean }
  | { ok: false; reason: RejectReason; detail: string };

export interface QueueOpts {
  actor: string;
  rootSeq: number;
  queue?: Step[];
  wrapRoot?: { type: string; payload: unknown; perceiverMapIds: string[]; actorEntityId?: string };
  /** When set, every event of this command is causedBy this seq (resolveDecision / cancel). */
  causedBy?: number;
  /** If the next step's preconditions fail, cancel the rest of the action. */
  cancelOnPreFail?: boolean;
  rootSource?: Source;
  rootActor?: Actor;
  rootAuthority?: Authority;
}

function creatureOf(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

function unique(ids: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (id && !out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

function mapsFor(state: WorldState, ids: readonly string[]): string[] {
  return unique(ids.map((id) => resolveMapId(state, id) ?? WORLD_MAP_ID));
}

function clonePending(pending: PendingAction): PendingAction {
  return JSON.parse(JSON.stringify(pending)) as PendingAction;
}

function hydrateAtom(atom: StepAtom, depth: number, id: string): Step {
  const step: Step = { id, kind: atom.kind, params: { ...(atom.params ?? {}) }, depth };
  if (atom.on) {
    const on: NonNullable<Step["on"]> = {};
    for (const [key, kids] of Object.entries(atom.on)) {
      if (!kids) {
        continue;
      }
      on[key as Outcome] = kids.map((child, index) => hydrateAtom(child, depth + 1, `${id}_${key}${index}`));
    }
    step.on = on;
  }
  return step;
}

export function hydrateAtoms(atoms: StepAtom[], depth: number, idPrefix: string): Step[] {
  return atoms.map((atom, index) => hydrateAtom(atom, depth, `${idPrefix}${index}`));
}

export function validateAtom(atom: StepAtom, allowed: StepKind[], bounds?: Record<string, unknown>): string | null {
  if (!allowed.includes(atom.kind)) {
    return `kind ${atom.kind} is not allowed`;
  }
  if (atom.kind === "rollDamage") {
    const formula = atom.params["formula"];
    const maxDice = bounds?.["maxDamageDice"];
    if (typeof formula === "string") {
      const parsed = parseFormula(formula);
      if (!parsed.ok) {
        return parsed.detail;
      }
      if (typeof maxDice === "number") {
        const n = parsed.terms.reduce((sum, term) => (term.kind === "dice" ? sum + term.n : sum), 0);
        if (n > maxDice) {
          return `at most ${maxDice} damage dice`;
        }
      }
    }
  }
  if (atom.kind === "addEffect") {
    const allowedSlugs = bounds?.["effectSlugs"];
    const raw = atom.params["effect"];
    let slug: string | undefined;
    if (typeof raw === "string") {
      slug = raw;
    } else if (raw && typeof raw === "object" && "slug" in raw && typeof (raw as { slug: unknown }).slug === "string") {
      slug = (raw as { slug: string }).slug;
    }
    if (Array.isArray(allowedSlugs) && slug !== undefined && !allowedSlugs.includes(slug)) {
      return `effect ${slug} is not allowed`;
    }
  }
  if (atom.kind === "heal") {
    const maxHeal = bounds?.["maxHeal"];
    const amount = atom.params["amount"];
    if (typeof maxHeal === "number" && typeof amount === "number" && amount > maxHeal) {
      return `heal exceeds ${maxHeal}`;
    }
  }
  return null;
}

function ctxFor(state: WorldState, actor: string, step: Step, extra?: Partial<PlaceholderCtx>): PlaceholderCtx {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : extra?.target;
  return {
    state,
    actor,
    target,
    self: extra?.self ?? actor,
    effect: extra?.effect,
    remaining: extra?.remaining,
    damageType: typeof step.params["type"] === "string" ? step.params["type"] : extra?.damageType,
  };
}

function preconditions(state: WorldState, actor: string, step: Step): { ok: true } | { ok: false; why: string } {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  switch (step.kind) {
    case "spendActions": {
      const entity = creatureOf(state, who);
      if (!entity) {
        return { ok: false, why: `no creature ${who}` };
      }
      return { ok: true };
    }
    case "check": {
      const roller = creatureOf(state, who);
      if (!roller) {
        return { ok: false, why: `no creature ${who}` };
      }
      const vs = step.params["vs"];
      if (vs && typeof vs === "object" && vs !== null && "target" in vs) {
        const vsTarget = (vs as { target: string }).target;
        if (!creatureOf(state, vsTarget)) {
          return { ok: false, why: `no target ${vsTarget}` };
        }
      }
      return { ok: true };
    }
    case "rollDamage":
    case "applyDamage":
    case "heal":
    case "addEffect":
    case "removeEffect":
    case "adjustEffect":
    case "startDying":
    case "knockOut":
    case "die": {
      const id = target ?? who;
      if (step.kind === "adjustEffect" && !target) {
        if (!creatureOf(state, actor)) {
          return { ok: false, why: `no creature ${actor}` };
        }
        return { ok: true };
      }
      if (!creatureOf(state, id)) {
        return { ok: false, why: `no creature ${id}` };
      }
      return { ok: true };
    }
    case "needsDecision":
    case "reaction":
      return { ok: true };
    default:
      return { ok: false, why: `unknown step ${step.kind}` };
  }
}

function rollD20(rng: WorldState["rng"], mode: FortuneMode): { faces: number[]; kept: number; rng: WorldState["rng"] } {
  const first = int(rng, 20);
  if (mode === "once") {
    return { faces: [first.value], kept: first.value, rng: first.rng };
  }
  const second = int(first.rng, 20);
  const kept = mode === "higher" ? Math.max(first.value, second.value) : Math.min(first.value, second.value);
  return { faces: [first.value, second.value], kept, rng: second.rng };
}

function selectFollowups(step: Step, outcome: Degree | undefined): Step[] {
  const on = step.on;
  if (!on) {
    return [];
  }
  const out: Step[] = [];
  if (outcome && on[outcome]) {
    out.push(...on[outcome]);
  }
  if (outcome === "success" || outcome === "critSuccess") {
    if (on.hit) {
      out.push(...on.hit);
    }
  }
  if (outcome === "failure" || outcome === "critFailure") {
    if (on.miss) {
      out.push(...on.miss);
    }
  }
  if (on.always) {
    out.push(...on.always);
  }
  return out;
}

function depthOk(steps: readonly Step[]): boolean {
  for (const step of steps) {
    if (step.depth > MAX_STEP_DEPTH) {
      return false;
    }
    if (step.on) {
      for (const kids of Object.values(step.on)) {
        if (kids && !depthOk(kids)) {
          return false;
        }
      }
    }
  }
  return true;
}

interface ResolveOk {
  ok: true;
  type: string;
  payload: unknown;
  outcome?: Degree;
  perceiverIds: string[];
  actorEntityId?: string;
  push?: Step[];
  afterCommit?: () => void;
  emitted?: boolean;
}

type ResolveResult = ResolveOk | { ok: false; reason: RejectReason; detail: string };

function rejectHalt(reason: RejectReason, detail: string): { ok: false; reason: RejectReason; detail: string } {
  return { ok: false, reason, detail };
}

function resolveCheck(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  actor: string,
  step: Step,
  mode: FortuneMode,
): ResolveResult {
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  const entity = creatureOf(session.working, who);
  if (!entity) {
    return rejectHalt("unknownRef", `unknown entity ${who}`);
  }
  const stat = String(step.params["stat"] ?? "perception");
  const eff = effective(session.working, who, stat);
  let dc: number | undefined;
  const rawDc = step.params["dc"];
  if (typeof rawDc === "number") {
    dc = rawDc;
  }
  const vs = step.params["vs"];
  if (vs && typeof vs === "object" && vs !== null && "target" in vs && "dc" in vs) {
    const vsTarget = String((vs as { target: string }).target);
    const vsDc = String((vs as { dc: string }).dc);
    const dcStat = vsDc === "ac" ? "ac" : vsDc.startsWith("dc:") ? vsDc : `dc:${vsDc}`;
    dc = effective(session.working, vsTarget, dcStat).value;
  }
  const rolled = rollD20(writer.working.rng, mode);
  writer.set(["rng"], rolled.rng);
  const total = rolled.kept + eff.value;
  const record: RollRecord = {
    formula: `1d20+${eff.value}`,
    faces: rolled.faces,
    modifiers: [
      { slug: "base", type: "untyped", selector: "all-checks", value: eff.base, source: "base" },
      ...eff.applied.map((mod) => ({
        slug: mod.slug,
        type: mod.type,
        selector: "all-checks" as const,
        value: mod.value,
        source: mod.from,
      })),
    ],
    total,
  };
  if (typeof step.params["label"] === "string") {
    record.label = step.params["label"];
  }
  let outcome: Degree | undefined;
  if (dc !== undefined) {
    record.dc = dc;
    record.degree = degreeOf(total, dc, rolled.kept);
    outcome = record.degree;
  }
  writer.setDice([record]);
  return {
    ok: true,
    type: "checkRolled",
    payload: { kind: "checkRolled", by: who, stat, roll: record, stepId: step.id },
    outcome,
    perceiverIds: [who],
    actorEntityId: who,
  };
}

function resolveStep(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  actor: string,
  step: Step,
  _rootSeq: number,
  fortune: FortuneMode,
): ResolveResult {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : actor;
  switch (step.kind) {
    case "spendActions": {
      const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
      const entity = creatureOf(writer.working, who);
      if (!entity) {
        return rejectHalt("unknownRef", `unknown entity ${who}`);
      }
      const n = Number(step.params["n"] ?? 0);
      if (!Number.isInteger(n) || n < 0) {
        return rejectHalt("schema", "spendActions n must be a non-negative integer");
      }
      const actions = creatureActions(entity);
      if (actions.left < n) {
        return rejectHalt("noActions", `${who} has ${actions.left} action(s) left, need ${n}`);
      }
      writer.engineSet(who, "fields.actions", { left: actions.left - n, reaction: actions.reaction }, "actions pinned, spend skipped");
      return {
        ok: true,
        type: "actionSpent",
        payload: { kind: "actionSpent", actor: who, cost: n },
        perceiverIds: [who],
        actorEntityId: who,
      };
    }
    case "check":
      return resolveCheck(session, writer, actor, step, fortune);
    case "rollDamage": {
      const formula = String(step.params["formula"] ?? "0");
      const parsed = parseFormula(formula);
      if (!parsed.ok) {
        return rejectHalt("schema", parsed.detail);
      }
      const doubled = step.params["double"] === true;
      const rolled = rollTerms(writer.working.rng, parsed, doubled ? { double: true } : {});
      writer.set(["rng"], rolled.rng);
      writer.setDice([rolled.record]);
      const apply: Step = {
        id: `${step.id}_apply`,
        kind: "applyDamage",
        depth: step.depth,
        params: {
          target,
          amount: rolled.record.total,
          raw: rolled.record.total,
          type: step.params["type"] ?? "untyped",
          ...(step.params["nonlethal"] === true ? { nonlethal: true } : {}),
          ...(doubled ? { crit: true } : {}),
        },
      };
      return {
        ok: true,
        type: "stepResolved",
        payload: { kind: "stepResolved", step, roll: rolled.record, outcome: "always" },
        outcome: undefined,
        perceiverIds: [target],
        actorEntityId: actor,
        push: [apply],
      };
    }
    case "applyDamage": {
      const amount = Number(step.params["amount"] ?? 0);
      const type = typeof step.params["type"] === "string" ? step.params["type"] : undefined;
      const path = typeof step.params["path"] === "string" ? step.params["path"] : undefined;
      const nonlethal = step.params["nonlethal"] === true;
      const crit = step.params["crit"] === true;
      const raw = typeof step.params["raw"] === "number" ? step.params["raw"] : amount;
      const afterIwr = typeof step.params["afterIwr"] === "number" ? step.params["afterIwr"] : amount;
      if (path === "fields.shield.hp") {
        const entity = creatureOf(writer.working, target);
        if (!entity?.fields.shield) {
          return {
            ok: true,
            type: "stepSkipped",
            payload: { kind: "stepSkipped", step, why: "no shield" },
            perceiverIds: [target],
            actorEntityId: target,
          };
        }
        const hp = entity.fields.shield.hp;
        const current = Math.max(0, hp.current - Math.max(0, amount));
        const next = { hardness: entity.fields.shield.hardness, hp: { current, max: hp.max } };
        writer.engineSet(target, "fields.shield", next, "shield pinned, damage not applied");
        const notes: string[] = [];
        if (current === 0 && hp.current > 0) {
          notes.push("shield destroyed");
        }
        return {
          ok: true,
          type: "damageDealt",
          payload: {
            kind: "damageDealt",
            target,
            raw,
            afterIwr: amount,
            type,
            path,
            notes,
            crit: false,
          },
          perceiverIds: [target],
          actorEntityId: target,
        };
      }
      const applied = writeDamage(writer, target, { amount, type, nonlethal, crit });
      if ("ok" in applied) {
        return rejectHalt("unknownRef", applied.detail);
      }
      const payload: Record<string, unknown> = {
        kind: "damageDealt",
        target,
        raw,
        afterIwr,
        crit,
        amount: applied.amount,
      };
      if (type !== undefined) {
        payload["type"] = type;
      }
      if (nonlethal) {
        payload["nonlethal"] = true;
      }
      return {
        ok: true,
        type: "damageDealt",
        payload,
        perceiverIds: [target],
        actorEntityId: target,
        afterCommit: () => {
          afterDamage(session, applied as DamageResult);
        },
      };
    }
    case "heal": {
      const entity = creatureOf(writer.working, target);
      if (!entity) {
        return rejectHalt("unknownRef", `unknown entity ${target}`);
      }
      const amount = Math.max(0, Number(step.params["amount"] ?? 0));
      const hp = entity.fields.hp;
      const current = Math.min(hp.max, hp.current + amount);
      writer.engineSet(target, "fields.hp", { ...hp, current }, "hp pinned, heal not applied");
      return {
        ok: true,
        type: "stepResolved",
        payload: { kind: "stepResolved", step, healed: current - hp.current },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    case "addEffect": {
      const spec = (step.params["effect"] as never) ?? { slug: String(step.params["slug"] ?? "") };
      const value = typeof step.params["value"] === "number" ? step.params["value"] : undefined;
      const added = applyAddEffect(writer, target, spec, `eff_${session.cmdId}_${step.id}`, value);
      if (!added.ok) {
        return rejectHalt(added.reason ?? "schema", added.detail);
      }
      return {
        ok: true,
        type: added.type,
        payload: added.payload,
        perceiverIds: [target],
        actorEntityId: target,
        afterCommit: () => {
          const entity = creatureOf(session.working, target);
          if (!entity) {
            return;
          }
          if (entity.fields.effects.some((effect) => effect.slug === "dead")) {
            afterDeadAdded(session, target);
          }
          afterDyingChanged(session, target);
        },
      };
    }
    case "removeEffect": {
      const effectId = typeof step.params["effectId"] === "string" ? step.params["effectId"] : undefined;
      const slug = typeof step.params["slug"] === "string" ? step.params["slug"] : undefined;
      const reason = step.params["reason"] === "expired" || step.params["reason"] === "hook" ? step.params["reason"] : "command";
      const removed = applyRemoveEffect(writer, target, { effectId, slug }, reason);
      if (!removed.ok) {
        if (reason === "expired" || reason === "hook") {
          return {
            ok: true,
            type: "stepSkipped",
            payload: { kind: "stepSkipped", step, why: removed.detail },
            perceiverIds: [target],
            actorEntityId: target,
          };
        }
        return rejectHalt(removed.reason ?? "unknownRef", removed.detail);
      }
      return {
        ok: true,
        type: removed.type,
        payload: removed.payload,
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    case "adjustEffect": {
      const who = typeof step.params["target"] === "string" ? step.params["target"] : actor;
      const effectId = typeof step.params["effectId"] === "string" ? step.params["effectId"] : undefined;
      const slug = typeof step.params["slug"] === "string" ? step.params["slug"] : undefined;
      const by = Number(step.params["by"] ?? 0);
      const adjusted = applyAdjustEffect(writer, who, { effectId, slug }, by);
      if (!adjusted.ok) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", step, why: adjusted.detail },
          perceiverIds: [who],
          actorEntityId: who,
        };
      }
      return {
        ok: true,
        type: adjusted.type,
        payload: adjusted.payload,
        perceiverIds: [who],
        actorEntityId: who,
      };
    }
    case "startDying": {
      startDying(session, target, step.params["crit"] === true);
      return { ok: true, type: "stepResolved", payload: { kind: "stepResolved", step }, perceiverIds: [target], actorEntityId: target, emitted: true };
    }
    case "knockOut": {
      knockOut(session, target);
      return { ok: true, type: "stepResolved", payload: { kind: "stepResolved", step }, perceiverIds: [target], actorEntityId: target, emitted: true };
    }
    case "die": {
      die(session, target);
      return { ok: true, type: "stepResolved", payload: { kind: "stepResolved", step }, perceiverIds: [target], actorEntityId: target, emitted: true };
    }
    case "needsDecision":
    case "reaction":
      return { ok: true, type: "stepResolved", payload: { kind: "stepResolved", step }, perceiverIds: [actor], actorEntityId: actor };
    default:
      return rejectHalt("schema", `unsupported step ${step.kind}`);
  }
}

function applyBefore(
  session: Session,
  actor: string,
  step: Step,
  skipIwr: boolean,
): { fortune: FortuneMode } {
  const collected = collectEffects(session.working, involvedIds(step, actor));
  const befores = matchingHooks(collected, "before", step, actor);
  const fortune = fortuneMode(befores);
  if (step.kind !== "applyDamage" || typeof step.params["path"] === "string" || skipIwr) {
    return { fortune };
  }
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const entity = target ? creatureOf(session.working, target) : undefined;
  const type = typeof step.params["type"] === "string" ? step.params["type"] : "untyped";
  const raw = typeof step.params["raw"] === "number" ? step.params["raw"] : typeof step.params["amount"] === "number" ? step.params["amount"] : 0;
  step.params["raw"] = raw;
  const parts = entity ? [fieldsIwr(entity)] : [];
  for (const item of befores) {
    if (item.hook.op.op === "iwr") {
      parts.push(iwrFromHook(item.hook.op));
    }
  }
  const iwr = applyIwr(raw, type, mergeIwr(parts));
  let amount = iwr.amount;
  for (const item of befores) {
    if (item.hook.op.op !== "reduceDamage") {
      continue;
    }
    const opType = item.hook.op.type;
    if (opType !== undefined && opType !== type && !typeMatchesOp(opType, type)) {
      continue;
    }
    const by = item.hook.op.by === "$value" ? (item.effect.value ?? 0) : item.hook.op.by;
    amount = Math.max(0, amount - by);
  }
  step.params["afterIwr"] = iwr.immune ? 0 : amount;
  step.params["amount"] = amount;
  return { fortune };
}

function typeMatchesOp(filter: string, damageType: string): boolean {
  return filter === damageType || (filter === "physical" && ["bludgeoning", "piercing", "slashing"].includes(damageType));
}

function reactionDecision(
  session: Session,
  actor: string,
  step: Step,
  pending: PendingAction,
): PendingAction["paused"] | { order: true; paused: NonNullable<PendingAction["paused"]> } | null {
  if (step.kind !== "applyDamage" || typeof step.params["path"] === "string") {
    return null;
  }
  if ((pending.answeredStepIds ?? []).includes(step.id)) {
    return null;
  }
  const collected = collectEffects(session.working, involvedIds(step, actor));
  let reactions = matchingHooks(collected, "reaction", step, actor);
  const consumed = new Set(pending.consumedReactionEffects ?? []);
  reactions = reactions.filter((item) => !consumed.has(item.effect.id));
  reactions = reactions.filter((item) => {
    const bearer = creatureOf(session.working, item.entityId);
    return bearer ? creatureActions(bearer).reaction : false;
  });
  if (pending.reactionOrder && pending.reactionOrder.length > 0) {
    reactions.sort((a, b) => {
      const ia = pending.reactionOrder!.indexOf(a.effect.id);
      const ib = pending.reactionOrder!.indexOf(b.effect.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  if (reactions.length === 0) {
    return null;
  }
  if (reactions.length > 1 && (pending.reactionOrder === undefined || pending.reactionOrder.length === 0)) {
    const ids = reactions.map((item) => item.effect.id);
    const options = [
      { id: "order-0-1", label: `${reactions[0]?.hook.label ?? "A"} then ${reactions[1]?.hook.label ?? "B"}`, steps: [] as Step[] },
      { id: "order-1-0", label: `${reactions[1]?.hook.label ?? "B"} then ${reactions[0]?.hook.label ?? "A"}`, steps: [] as Step[] },
    ];
    return {
      order: true,
      paused: {
        stepId: step.id,
        decision: {
          id: session.nextDecisionId(),
          prompt: "Two reactions apply. Which order?",
          context: { kind: "hookOrder", effectIds: ids },
          allowed: [],
          options,
          decider: { kind: "gm" },
        },
      },
    };
  }
  const item = reactions[0];
  if (!item) {
    return null;
  }
  const amount = Number(step.params["amount"] ?? 0);
  const reduceBy = item.effect.value ?? 0;
  return {
    stepId: step.id,
    decision: {
      id: session.nextDecisionId(),
      prompt: item.hook.label,
      rulesText: item.hook.label === "Shield Block" ? "Player Core: Raise a Shield / Shield Block." : undefined,
      context: {
        kind: "reaction",
        effectId: item.effect.id,
        bearerId: item.entityId,
        stepId: step.id,
        reduceBy,
        amount,
        damageType: step.params["type"],
        offer: item.hook.offer,
      },
      allowed: ["applyDamage", "removeEffect", "heal", "addEffect"],
      options: [
        { id: "use", label: item.hook.label, steps: [] },
        { id: "decline", label: "Decline", steps: [] },
      ],
      decider: { kind: "controller", entity: item.entityId },
    },
  };
}

function emit(
  session: Session,
  writer: ReturnType<Session["begin"]>,
  opts: QueueOpts,
  pending: PendingAction | null,
  meta: {
    type: string;
    payload: unknown;
    eventCmdId: string;
    perceiverMapIds: string[];
    actorEntityId?: string;
  },
): void {
  writer.set(["pending"], pending);
  const causedBy = opts.causedBy ?? (session.drafts.length > 0 ? opts.rootSeq : undefined);
  const isRoot = session.drafts.length === 0;
  session.commit(writer, {
    ...meta,
    causedBy,
    source: isRoot ? opts.rootSource : "engine",
    actor: isRoot ? opts.rootActor : { kind: "engine" },
    authority: isRoot ? opts.rootAuthority : "engine",
  });
}

function needsDecisionFromStep(session: Session, _actor: string, step: Step): NonNullable<PendingAction["paused"]> {
  const params = step.params;
  const allowed = Array.isArray(params["allowed"]) ? (params["allowed"] as StepKind[]) : (catalogEffectSlugs() as unknown as StepKind[]);
  const decider = (params["decider"] as PendingAction["paused"] extends infer P ? P extends { decision: { decider: infer D } } ? D : never : never) ?? { kind: "gm" as const };
  return {
    stepId: step.id,
    decision: {
      id: session.nextDecisionId(),
      prompt: String(params["prompt"] ?? "Decision needed"),
      rulesText: typeof params["rulesText"] === "string" ? params["rulesText"] : undefined,
      context: params["context"] ?? { stepId: step.id },
      allowed: allowed.length > 0 ? allowed : ["rollDamage", "heal", "addEffect", "removeEffect"],
      options: Array.isArray(params["options"]) ? (params["options"] as never) : undefined,
      bounds: typeof params["bounds"] === "object" && params["bounds"] !== null ? (params["bounds"] as Record<string, unknown>) : undefined,
      decider: decider as { kind: "gm" } | { kind: "controller"; entity: string },
    },
  };
}

export function runQueue(session: Session, opts: QueueOpts): QueueHalt {
  let pending: PendingAction =
    session.working.pending ??
    ({
      rootSeq: opts.rootSeq,
      actor: opts.actor,
      queue: opts.queue ? JSON.parse(JSON.stringify(opts.queue)) as Step[] : [],
      stepsRun: 0,
    } satisfies PendingAction);
  if (opts.queue && session.working.pending === null) {
    pending = {
      rootSeq: opts.rootSeq,
      actor: opts.actor,
      queue: JSON.parse(JSON.stringify(opts.queue)) as Step[],
      stepsRun: 0,
    };
  }

  if (opts.wrapRoot) {
    const writer = session.begin();
    emit(session, writer, opts, clonePending(pending), {
      type: opts.wrapRoot.type,
      payload: opts.wrapRoot.payload,
      eventCmdId: session.cmdId,
      perceiverMapIds: opts.wrapRoot.perceiverMapIds,
      actorEntityId: opts.wrapRoot.actorEntityId,
    });
  }

  let cancelOnPreFail = opts.cancelOnPreFail === true;
  while (pending.queue.length > 0) {
    if (pending.stepsRun >= MAX_STEPS_PER_ACTION) {
      return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
    }
    const step = pending.queue[0];
    if (!step) {
      break;
    }
    if (step.depth > MAX_STEP_DEPTH || !depthOk([step])) {
      return rejectHalt("depthLimit", `step depth exceeds ${MAX_STEP_DEPTH}`);
    }

    const resolved: Step = {
      ...step,
      params: resolveParams(step.params, ctxFor(session.working, pending.actor, step)),
    };

    const pre = preconditions(session.working, pending.actor, resolved);
    if (!pre.ok) {
      if (cancelOnPreFail) {
        cancelRest(session, opts, pre.why);
        return { ok: true, paused: false };
      }
      pending.queue.shift();
      pending.stepsRun += 1;
      const writer = session.begin();
      const rest = pending.queue.length === 0 ? null : clonePending(pending);
      emit(session, writer, opts, rest, {
        type: "stepSkipped",
        payload: { kind: "stepSkipped", step: resolved, why: pre.why },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      if (rest === null) {
        pending = { ...pending, queue: [] };
      }
      continue;
    }

    cancelOnPreFail = false;
    if (resolved.kind === "needsDecision") {
      pending.queue.shift();
      pending.paused = needsDecisionFromStep(session, pending.actor, resolved);
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: pending.paused.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }

    const skipIwr = (pending.answeredStepIds ?? []).includes(step.id) && resolved.params["afterIwr"] !== undefined;
    const before = applyBefore(session, pending.actor, resolved, skipIwr);
    pending.queue[0] = { ...step, params: resolved.params };
    const reaction = reactionDecision(session, pending.actor, resolved, pending);
    if (reaction && "order" in reaction) {
      pending.paused = reaction.paused;
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: reaction.paused.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }
    if (reaction) {
      pending.paused = reaction;
      const writer = session.begin();
      emit(session, writer, opts, clonePending(pending), {
        type: "decisionRequested",
        payload: { kind: "decisionRequested", decision: reaction.decision },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
      });
      return { ok: true, paused: true };
    }

    const writer = session.begin();
    const result = resolveStep(session, writer, pending.actor, resolved, opts.rootSeq, before.fortune);
    if (!result.ok) {
      return result;
    }

    pending.queue.shift();
    pending.stepsRun += 1;
    const follow = selectFollowups(step, result.outcome);
    const afterHooks = matchingHooks(collectEffects(writer.working, involvedIds(resolved, pending.actor)), "after", resolved, pending.actor);
    const afterSteps: Step[] = [];
    for (const item of afterHooks) {
      const hydrated = hydrateAtoms(item.hook.push, resolved.depth + 1, `${resolved.id}_after_`);
      const withParams = hydrated.map((child) => ({
        ...child,
        params: resolveParams(child.params, ctxFor(writer.working, pending.actor, child, { self: item.entityId, effect: item.effect })),
      }));
      afterSteps.push(...withParams);
    }
    const pushed = [...(result.push ?? []), ...follow];
    pending.queue = [...afterSteps, ...pushed, ...pending.queue];
    if (pending.queue.length + pending.stepsRun > MAX_STEPS_PER_ACTION) {
      return rejectHalt("depthLimit", `more than ${MAX_STEPS_PER_ACTION} steps`);
    }
    if (!depthOk(pending.queue)) {
      return rejectHalt("depthLimit", `step depth exceeds ${MAX_STEP_DEPTH}`);
    }

    const nextPending = pending.queue.length === 0 ? null : clonePending(pending);
    if (!result.emitted) {
      emit(session, writer, opts, nextPending, {
        type: result.type,
        payload: result.payload,
        eventCmdId: session.drafts.length === 0 ? session.cmdId : session.nextStepEventId(),
        perceiverMapIds: mapsFor(writer.working, result.perceiverIds),
        actorEntityId: result.actorEntityId,
      });
    } else if (nextPending === null || session.working.pending !== nextPending) {
      const extra = session.begin();
      extra.set(["pending"], nextPending);
      session.commit(extra, {
        type: "stepResolved",
        payload: { kind: "stepResolved", step: resolved },
        eventCmdId: session.nextStepEventId(),
        perceiverMapIds: mapsFor(session.working, [pending.actor]),
        actorEntityId: pending.actor,
        causedBy: opts.causedBy ?? opts.rootSeq,
      });
    }
    result.afterCommit?.();
    if (nextPending === null) {
      return { ok: true, paused: false };
    }
  }

  if (session.working.pending !== null) {
    const writer = session.begin();
    writer.set(["pending"], null);
    session.commit(writer, {
      type: "stepResolved",
      payload: { kind: "stepResolved", why: "queue empty" },
      eventCmdId: session.nextStepEventId(),
      perceiverMapIds: mapsFor(session.working, [opts.actor]),
      actorEntityId: opts.actor,
      causedBy: opts.causedBy ?? opts.rootSeq,
    });
  }
  return { ok: true, paused: false };
}

export function cancelRest(session: Session, opts: QueueOpts, why: string): void {
  const writer = session.begin();
  writer.set(["pending"], null);
  session.commit(writer, {
    type: "actionCancelled",
    payload: { kind: "actionCancelled", rootSeq: opts.rootSeq, why },
    eventCmdId: session.nextStepEventId(),
    perceiverMapIds: mapsFor(session.working, [opts.actor]),
    actorEntityId: opts.actor,
    causedBy: opts.rootSeq,
  });
}

export interface TurnPrep {
  expiring: { entityId: string; effectId: string; effect: import("../types.ts").EffectInstance }[];
  ticks: { entityId: string; effects: import("../types.ts").EffectInstance[] }[];
}

export function collectTurnWork(state: WorldState, actor: string, point: "turnStart" | "turnEnd"): TurnPrep {
  const expiring: TurnPrep["expiring"] = [];
  const ticks: TurnPrep["ticks"] = [];
  for (const entity of Object.values(state.entities)) {
    if (!isCreature(entity)) {
      continue;
    }
    let changed = false;
    const next = [];
    for (const effect of entity.fields.effects) {
      const duration = effect.duration;
      if (duration.kind === "untilTurnStart" && point === "turnStart" && duration.of === actor) {
        expiring.push({ entityId: entity.id, effectId: effect.id, effect });
        next.push(effect);
        continue;
      }
      if (duration.kind === "untilTurnEnd" && point === "turnEnd" && duration.of === actor) {
        expiring.push({ entityId: entity.id, effectId: effect.id, effect });
        next.push(effect);
        continue;
      }
      if (duration.kind === "rounds" && duration.endsAt === point && duration.of === actor) {
        if (duration.n <= 1) {
          expiring.push({ entityId: entity.id, effectId: effect.id, effect });
          next.push(effect);
          continue;
        }
        next.push({ ...effect, duration: { ...duration, n: duration.n - 1 } });
        changed = true;
        continue;
      }
      next.push(effect);
    }
    if (changed) {
      ticks.push({ entityId: entity.id, effects: next });
    }
  }
  return { expiring, ticks };
}

export function turnTimingSteps(state: WorldState, actor: string, point: "turnStart" | "turnEnd", work: TurnPrep): Step[] {
  const steps: Step[] = [];
  let n = 0;
  for (const item of work.expiring) {
    for (const hook of item.effect.hooks) {
      if (hook.kind !== "timing" || hook.at !== "expire") {
        continue;
      }
      const hydrated = hydrateAtoms(hook.push, 0, `expire${n}_`);
      for (const child of hydrated) {
        child.params = resolveParams(child.params, {
          state,
          actor,
          self: item.entityId,
          effect: item.effect,
          target: item.entityId,
        });
        steps.push(child);
      }
    }
    n += 1;
    steps.push({
      id: `exp${n}`,
      kind: "removeEffect",
      depth: 0,
      params: { target: item.entityId, effectId: item.effectId, reason: "expired" },
    });
  }
  const actorEntity = creatureOf(state, actor);
  if (actorEntity) {
    const remainingIds = new Set(work.expiring.filter((item) => item.entityId === actor).map((item) => item.effectId));
    for (const effect of actorEntity.fields.effects) {
      if (remainingIds.has(effect.id)) {
        continue;
      }
      for (const hook of effect.hooks) {
        if (hook.kind !== "timing" || hook.at !== point) {
          continue;
        }
        const hydrated = hydrateAtoms(hook.push, 0, `t${n}_`);
        n += 1;
        for (const child of hydrated) {
          child.params = resolveParams(child.params, {
            state,
            actor,
            self: actor,
            effect,
            target: actor,
          });
          steps.push(child);
        }
      }
    }
  }
  return steps;
}
