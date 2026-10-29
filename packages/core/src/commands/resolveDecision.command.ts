import { Session } from "../draft.ts";
import { resolveMapId } from "../location.ts";
import { creatureActions } from "../rules/effects.ts";
import { hydrateAtoms } from "../rules/hydrate.ts";
import { resolveParams } from "../rules/placeholders.ts";
import { validateAtom } from "../rules/runner.ts";
import { creatureOf, finalize, finishQueue, reject, runQueue, stampRoot, unique } from "../runtime.ts";
import type { PendingAction, Step, StepAtom } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "resolveDecision",
  run: (ctx) => {
    const command = ctx.command;
    const pending = ctx.state.pending;
    if (!pending?.paused) {
      return reject("noPendingAction", "no pending decision");
    }
    if (pending.rootSeq !== command.rootSeq || pending.paused.decision.id !== command.decisionId) {
      return reject("badDecision", "decision does not match the pending action");
    }
    const decision = pending.paused.decision;
    const next: PendingAction = JSON.parse(JSON.stringify(pending)) as PendingAction;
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
      atoms = option.steps.map((step) => ({ kind: step.kind, params: step.params, ...(step.on ? { on: step.on } : {}) })) as StepAtom[];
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
    if (kind === "hookOrder") {
      const ids = Array.isArray(context?.["effectIds"]) ? (context["effectIds"] as string[]) : [];
      next.reactionOrder = optionId === "order-1-0" ? [ids[1] ?? ids[0] ?? "", ids[0] ?? ""] : ids;
    }
    if (kind === "reaction") {
      const effectId = String(context?.["effectId"] ?? "");
      const bearerId = String(context?.["bearerId"] ?? "");
      const stepId = String(context?.["stepId"] ?? "");
      const reduceBy = Number(context?.["reduceBy"] ?? 0);
      const amount = Number(context?.["amount"] ?? 0);
      const damageType = typeof context?.["damageType"] === "string" ? context["damageType"] : "untyped";
      const offer = Array.isArray(context?.["offer"]) ? (context["offer"] as StepAtom[]) : [];
      next.consumedReactionEffects = [...(next.consumedReactionEffects ?? []), effectId];
      next.answeredStepIds = [...(next.answeredStepIds ?? []), stepId];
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
          const remaining = Math.max(0, amount - reduceBy);
          const current = next.queue[0];
          if (current && current.kind === "applyDamage") {
            current.params["amount"] = remaining;
            current.params["afterIwr"] = remaining;
          }
          const hydrated = hydrateAtoms(offer, (current?.depth ?? 0) + 1, "rx_");
          const filled: Step[] = hydrated.map((step) => ({
            ...step,
            params: resolveParams(step.params, {
              state: writer.working,
              actor: pending.actor,
              self: bearerId,
              target: bearerId,
              remaining,
              damageType,
              effect: bearer.fields.effects.find((effect) => effect.id === effectId),
            }),
          }));
          next.queue = [...filled, ...next.queue];
        }
      }
    } else if (atoms.length > 0 && kind !== "hookOrder") {
      const hydrated = hydrateAtoms(atoms, 0, "ans_");
      next.queue = [...hydrated, ...next.queue];
    }

    writer.set(["pending"], next.queue.length > 0 || next.paused ? next : null);
    session.commit(writer, {
      type: "decisionResolved",
      payload: { kind: "decisionResolved", decisionId: command.decisionId, answer: command.answer },
      eventCmdId: ctx.env.cmdId,
      perceiverMapIds: unique([resolveMapId(writer.working, pending.actor)]),
      actorEntityId: pending.actor,
      source: ctx.env.source,
      actor: ctx.env.actor,
      authority: ctx.authority,
      causedBy: pending.rootSeq,
    });
    if (writer.working.pending === null) {
      return finalize(ctx.state, session, ctx.visibility);
    }
    const halt = runQueue(
      session,
      stampRoot(
        { actor: pending.actor, rootSeq: pending.rootSeq, causedBy: pending.rootSeq, cancelOnPreFail: true },
        ctx.env,
        ctx.authority,
      ),
    );
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
