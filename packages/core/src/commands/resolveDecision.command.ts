import { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { activityOf } from "../rules/activity-def.ts";
import { creatureActions } from "../rules/effects.ts";
import { hydrateAtoms } from "../rules/hydrate.ts";
import { resolveParams } from "../rules/placeholders.ts";
import { runQueue, validateAtom } from "../rules/runner.ts";
import { creatureOf, finalize, finishQueue, reject, stampRoot, unique } from "../runtime.ts";
import type { CampaignPending, Step, StepAtom } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "resolveDecision",
  run: (ctx) => {
    const command = ctx.command;
    const pending = ctx.state.pending;
    if (!pending?.paused) {
      return reject("noPendingAction", "no pending decision");
    }
    const activity = activityOf(ctx.state, pending.paused.activityId);
    const rootSeq = activity?.fields.rootSeq ?? 0;
    if (rootSeq !== command.rootSeq || pending.paused.decision.id !== command.decisionId) {
      return reject("badDecision", "decision does not match the pending action");
    }
    const decision = pending.paused.decision;
    const next: CampaignPending = JSON.parse(JSON.stringify(pending)) as CampaignPending;
    delete next.paused;
    const context = decision.context as Record<string, unknown> | undefined;
    const kind = context && typeof context["kind"] === "string" ? context["kind"] : undefined;
    let optionId: string | undefined;
    let atoms: StepAtom[] = [];
    if ("optionId" in command.answer) {
      optionId = command.answer.optionId;
      const option = decision.options?.find((item) => item.id === optionId);
      if (!option) {
        return reject("badDecision", `unknown option ${optionId}`);
      }
      atoms = option.steps.map((step) => ({ kind: step.kind, params: step.params, ...(step.as ? { as: step.as } : {}) }));
    } else {
      for (const atom of command.answer.steps) {
        const err = validateAtom(atom, decision.allowed, decision.bounds);
        if (err) {
          return reject("badDecision", err);
        }
      }
      atoms = command.answer.steps;
    }

    const session = new Session(ctx.env.cmdId, ctx.state, false);
    const writer = session.begin();
    if (activity) {
      writer.engineSet(activity.id, "fields", { ...activity.fields, status: "running" }, "activity pinned, resume skipped");
    }
    if (kind === "hookOrder") {
      const ids = Array.isArray(context?.["effectIds"]) ? (context["effectIds"] as string[]) : [];
      next.reactionOrder = optionId === "order-1-0" ? [ids[1] ?? ids[0] ?? "", ids[0] ?? ""] : ids;
    }
    if (kind === "reaction") {
      const effectId = String(context?.["effectId"] ?? "");
      const bearerId = String(context?.["bearerId"] ?? "");
      const reduceBy = Number(context?.["reduceBy"] ?? 0);
      const amount = Number(context?.["amount"] ?? 0);
      const remaining = Number(context?.["remaining"] ?? Math.max(0, amount - reduceBy));
      const damageType = typeof context?.["damageType"] === "string" ? context["damageType"] : "untyped";
      const offer = Array.isArray(context?.["offer"]) ? (context["offer"] as StepAtom[]) : [];
      next.consumedReactionEffects = [...(next.consumedReactionEffects ?? []), effectId];
      // Do not mark the whole step answered. Another reaction on this step
      // still has to run, in reactionOrder, after this offer. The spent
      // reaction (or this consumed id, when nothing was queued) keeps it
      // from being offered twice.
      if (optionId === "use") {
        const bearer = creatureOf(writer.working, bearerId);
        const still = bearer?.fields.effects.some((effect) => effect.id === effectId);
        const hasReaction = bearer ? creatureActions(bearer).reaction : false;
        if (!bearer || !still || !hasReaction) {
          writer.warnings.push("reaction no longer valid; continuing without it");
        } else {
          writer.engineSet(
            bearerId,
            "fields.actions",
            { left: creatureActions(bearer).left, reaction: false },
            "actions pinned, reaction not spent",
          );
          const hydrated = hydrateAtoms(offer);
          const filled: Step[] = hydrated.map((step) => ({
            ...step,
            params: resolveParams(step.params, {
              state: writer.working,
              actor: activity?.fields.actor ?? pending.paused?.activityId ?? bearerId,
              self: bearerId,
              target: bearerId,
              remaining,
              damageType,
              activityId: activity?.id ?? pending.paused?.activityId,
              parentId: activity?.fields.parent,
              effect: bearer.fields.effects.find((effect) => effect.id === effectId),
            }),
          }));
          const entries = filled.map((step, index) => ({
            activityId: pending.paused!.activityId,
            step,
            depth: 0,
            id: `${ctx.env.cmdId}_rx${index}`,
          }));
          next.queue = [...entries, ...next.queue];
        }
      }
    } else if (atoms.length > 0 && kind !== "hookOrder") {
      const hydrated = hydrateAtoms(atoms);
      const entries = hydrated.map((step, index) => ({
        activityId: pending.paused!.activityId,
        step,
        depth: 0,
        id: `${ctx.env.cmdId}_ans${index}`,
      }));
      next.queue = [...entries, ...next.queue];
    }

    writer.set(["pending"], next.queue.length > 0 || next.paused ? next : null);
    session.commit(writer, {
      type: "decisionResolved",
      payload: { kind: "decisionResolved", decisionId: command.decisionId, answer: command.answer },
      eventCmdId: ctx.env.cmdId,
      perceiverMapIds: unique([resolveMapId(writer.working, activity?.fields.actor ?? "")]),
      actorEntityId: activity?.fields.actor,
      source: ctx.env.source,
      actor: ctx.env.actor,
      authority: ctx.authority,
      causedBy: rootSeq,
    });
    if (writer.working.pending === null) {
      return finalize(ctx.state, session, ctx.visibility);
    }
    const halt = runQueue(
      session,
      stampRoot(
        { actor: activity?.fields.actor ?? "", rootSeq, causedBy: rootSeq, cancelOnPreFail: true },
        ctx.env,
        ctx.authority,
      ),
    );
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
