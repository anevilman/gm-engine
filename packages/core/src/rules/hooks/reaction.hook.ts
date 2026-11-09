import type { Session } from "../../draft.ts";
import type { CampaignPending, QueueEntry, Step } from "../../types.ts";
import { activityOf } from "../activity-def.ts";
import { creatureOf } from "../actors.ts";
import { creatureActions } from "../effects.ts";
import { defineHook } from "../hook-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";

function rollTotal(session: Session, activityId: string, step: Step): number {
  if (typeof step.params["amount"] === "number") {
    return Number(step.params["amount"]);
  }
  const activity = activityOf(session.working, activityId);
  const rolled = activity?.fields["rollDamage"] as { total?: number } | undefined;
  if (typeof rolled?.total === "number") {
    return rolled.total;
  }
  return 0;
}

/**
 * Offer the next reaction on this step, or a GM order question when two
 * are live and no order has been chosen. Bearers without a creature reaction
 * (items, maps) are skipped.
 */
export function reactionDecision(
  session: Session,
  actor: string,
  step: Step,
  pending: CampaignPending,
  entry: QueueEntry,
): CampaignPending["paused"] | { order: true; paused: NonNullable<CampaignPending["paused"]> } | null {
  if ((pending.answeredStepIds ?? []).includes(entry.id)) {
    return null;
  }
  const collected = collectEffects(session.working, involvedIds(step, actor));
  let reactions = matchingHooks(collected, "reaction", step, actor, session.working);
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
        activityId: entry.activityId,
        stepId: entry.id,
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
  const amount = rollTotal(session, entry.activityId, step);
  const reduceBy = item.effect.value ?? 0;
  return {
    activityId: entry.activityId,
    stepId: entry.id,
    decision: {
      id: session.nextDecisionId(),
      prompt: item.hook.label,
      rulesText: item.hook.label === "Shield Block" ? "Player Core: Raise a Shield / Shield Block." : undefined,
      context: {
        kind: "reaction",
        effectId: item.effect.id,
        bearerId: item.entityId,
        stepId: entry.id,
        activityId: entry.activityId,
        reduceBy,
        amount,
        remaining: Math.max(0, amount - reduceBy),
        damageType: step.params["type"],
        offer: item.hook.offer,
      },
      allowed: ["applyDamage", "removeEffect", "heal", "addEffect", "adjustActivity", "startActivity"],
      options: [
        { id: "use", label: item.hook.label, steps: [] },
        { id: "decline", label: "Decline", steps: [] },
      ],
      decider: { kind: "controller", entity: item.entityId },
    },
  };
}

export default defineHook({ kind: "reaction" });
