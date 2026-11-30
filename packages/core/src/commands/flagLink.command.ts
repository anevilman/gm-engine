import { reject, runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { linkReview } from "./link-review.ts";

export default defineCommand({
  kind: "flagLink",
  slash: {
    usage: "/flagLink <id> <reason>",
    parse: (tokens) => {
      const id = tokens[0];
      const reason = tokens.slice(1).join(" ");
      if (!id || !reason) {
        return { ok: false, detail: "usage: /flagLink <id> <reason>" };
      }
      return { ok: true, command: { kind: "flagLink", id, flag: "noCandidate", reason } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const map = ctx.state.maps[command.id];
      const entity = ctx.state.entities[command.id];
      if (!map && (!entity || entity.kind === "activity")) {
        return reject("unknownRef", `unknown id ${command.id}`);
      }
      const bucket = map ? "maps" : "entities";
      writer.set(
        [bucket, command.id, "linkReview"],
        linkReview({
          reason: command.reason,
          model: command.model,
          attempt: command.attempt,
          failures: command.failures,
          flag: "noCandidate",
        }),
      );
      const perceiver = map ? command.id : entity && entity.location.kind === "map" ? entity.location.mapId : ctx.state.worldMapId;
      return { perceiverMapIds: [perceiver], type: "flagLink", payload: command };
    }),
});