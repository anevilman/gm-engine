import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { linkReview } from "./link-review.ts";

export default defineCommand({
  kind: "addLink",
  slash: {
    usage: "/addLink <sourceId> <type> <targetId> <reason>",
    parse: (tokens) => {
      const sourceId = tokens[0];
      const type = tokens[1];
      const targetId = tokens[2];
      const reason = tokens.slice(3).join(" ");
      if (!sourceId || !type || !targetId || !reason) {
        return { ok: false, detail: "usage: /addLink <sourceId> <type> <targetId> <reason>" };
      }
      return { ok: true, command: { kind: "addLink", sourceId, type, targetId, reason } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (command.type === "parent") {
        return reject("invariant", "parent is not a link type");
      }
      const source = ctx.state.entities[command.sourceId];
      if (!source || source.kind === "activity") {
        return reject("unknownRef", `unknown entity ${command.sourceId}`);
      }
      if (command.targetId === command.sourceId) {
        return reject("invariant", "a link cannot target itself");
      }
      const targetMap = ctx.state.maps[command.targetId];
      const targetEntity = ctx.state.entities[command.targetId];
      if (!targetMap && (!targetEntity || targetEntity.kind === "activity")) {
        return reject("unknownRef", `unknown link target ${command.targetId}`);
      }
      if (command.placement) {
        if (!targetMap) {
          return reject("invariant", "placement target must be a map");
        }
        writer.set(["entities", command.sourceId, "location"], { kind: "map", mapId: command.targetId });
        writer.del(["entities", command.sourceId, "unplaced"]);
        writer.set(
          ["entities", command.sourceId, "linkReview"],
          linkReview({
            reason: command.reason,
            model: command.model,
            attempt: command.attempt,
            fallback: command.fallback,
            failures: command.failures,
          }),
        );
        const perceiverMapIds = [command.targetId];
        if (source.location.kind === "map") {
          perceiverMapIds.push(source.location.mapId);
        }
        return { perceiverMapIds, type: "addLink", payload: command };
      }
      if (!command.type) {
        return reject("schema", "type is required");
      }
      const id = `link_${ctx.env.cmdId}`;
      const link = {
        id,
        sourceId: command.sourceId,
        type: command.type,
        targetId: command.targetId,
        reason: command.reason,
        ...(command.fallback ? { fallback: true as const } : {}),
        ...(command.model ? { model: command.model } : {}),
        ...(command.attempt !== undefined ? { attempt: command.attempt } : {}),
        ...(command.failures && command.failures.length > 0
          ? { failures: command.failures.map((row) => ({ attempt: row.attempt, kind: row.kind })) }
          : {}),
      };
      writer.set(["links"], [...(writer.working.links ?? []), link]);
      const perceiverMapIds = [targetMap ? command.targetId : undefined];
      if (source.location.kind === "map") {
        perceiverMapIds.push(source.location.mapId);
      }
      return { perceiverMapIds: perceiverMapIds.filter((item): item is string => Boolean(item)), type: "addLink", payload: command };
    }),
});
