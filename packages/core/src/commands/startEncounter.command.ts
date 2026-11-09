import { isCreature, isUnconsciousOrDead, resolveMapId } from "../location.ts";
import { savingThrow, setEncounter, startActivity } from "../rules/step-builders.ts";
import { runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { resolveEntity, resolveMap } from "./slash-default.ts";
import type { ActivityView } from "../rules/activity-def.ts";

function orderOf(a: ActivityView, ids: string[]): string[] {
  const bag = a as ActivityView & Record<string, { total?: number } | undefined>;
  return ids
    .map((id, index) => ({ id, index, total: bag[`init${index}`]?.total ?? 0 }))
    .sort((left, right) => right.total - left.total || left.index - right.index)
    .map((row) => row.id);
}

export default defineCommand({
  kind: "startEncounter",
  slash: {
    usage: "/startEncounter <map> <participant>...",
    parse: (tokens, state) => {
      const mapTok = tokens[0];
      if (!mapTok || tokens.length < 2) {
        return { ok: false, detail: "need a map and at least one participant" };
      }
      const map = resolveMap(state, mapTok);
      if (!map.ok) {
        return map;
      }
      const participants: string[] = [];
      for (const token of tokens.slice(1)) {
        const who = resolveEntity(state, token);
        if (!who.ok) {
          return who;
        }
        participants.push(who.entity.id);
      }
      return { ok: true, command: { kind: "startEncounter", mapId: map.id, participants } };
    },
  },
  steps(a, step) {
    const ids = Array.isArray(a.participants) ? a.participants.map(String) : [];
    const stats = Array.isArray(a.initiativeStats) ? a.initiativeStats.map(String) : [];
    if (step < ids.length) {
      const who = ids[step] ?? a.actor;
      return { do: [savingThrow(who, { stat: stats[step] ?? "perception", dc: 0, as: `init${step}` })], next: step + 1 };
    }
    if (step === ids.length) {
      const mapId = typeof a.mapId === "string" ? a.mapId : "world";
      return { do: [setEncounter({ mapId, order: orderOf(a, ids), round: 1 })], next: step + 1 };
    }
    if (step === ids.length + 1) {
      const first = orderOf(a, ids)[0];
      if (!first) {
        return { done: true };
      }
      return { do: [startActivity("start-turn", { actor: first })], done: true };
    }
    return { done: true };
  },
  run: (ctx) => {
    const command = ctx.command;
    if (ctx.state.encounter) {
      return reject("invariant", "an encounter is already active");
    }
    if (!ctx.state.maps[command.mapId]) {
      return reject("unknownRef", `unknown map ${command.mapId}`);
    }
    if (new Set(command.participants).size !== command.participants.length) {
      return reject("invariant", "encounter participants must be unique");
    }
    const initiativeStats: string[] = [];
    for (const id of command.participants) {
      const entity = ctx.state.entities[id];
      if (!entity) {
        return reject("unknownRef", `unknown entity ${id}`);
      }
      if (!isCreature(entity)) {
        return reject("invariant", `${id} cannot roll initiative`);
      }
      if (isUnconsciousOrDead(entity)) {
        return reject("invariant", `${id} cannot join an encounter`);
      }
      initiativeStats.push(entity.fields.initiative ?? "perception");
    }
    const actor = command.participants[0];
    if (!actor) {
      return reject("schema", "encounter needs a participant");
    }
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    const begun = beginCommandActivity(
      session,
      stampRoot(
        {
          actor,
          rootSeq,
          wrapRoot: {
            type: "startEncounter",
            payload: command,
            perceiverMapIds: unique([command.mapId, ...command.participants.map((id) => resolveMapId(ctx.state, id) ?? command.mapId)]),
            actorEntityId: actor,
          },
        },
        ctx.env,
        ctx.authority,
      ),
      {
        command: "startEncounter",
        actor,
        targets: command.participants,
        params: { mapId: command.mapId, participants: command.participants, initiativeStats },
      },
    );
    if (!begun.ok) {
      return reject(begun.reason, begun.detail);
    }
    const halt = runQueue(session, stampRoot({ actor, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});
