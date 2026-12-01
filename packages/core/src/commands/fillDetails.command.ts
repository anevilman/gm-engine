import { collidingNames, narrativeLocks, rejectedDetailName, skippedNarrativeFields } from "../narrative.ts";
import { notesLint } from "../notes-lint.ts";
import { reject, runPatches } from "../runtime.ts";
import { validateEntity, validateMapNode } from "../state.ts";
import { defineCommand } from "./command-def.ts";
import { detailReview } from "./detail-review.ts";

const NAME_MAX = 60;
const DESCRIPTION_MAX = 800;

/**
 * Validated write to narrative fields only (`name`, `description`).
 * Pinned and GM-written fields are left as they are and noted on `detailReview`.
 * A colliding name is rejected. A stat-like number is rejected.
 * A blank name, an id-prefix token, or a name equal to a campaign id is rejected
 * by `rejectedDetailName`. A name that only contains an id is allowed.
 * A description may replace existing text. It is never truncated.
 * The model never writes state except through this command.
 */
export default defineCommand({
  kind: "fillDetails",
  slash: {
    usage: "/fillDetails <id> <reason>",
    parse: (tokens) => {
      const id = tokens[0];
      const reason = tokens.slice(1).join(" ");
      if (!id || !reason) {
        return { ok: false, detail: "usage: /fillDetails <id> <reason>" };
      }
      return { ok: true, command: { kind: "fillDetails", id, reason } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const locks = narrativeLocks(ctx.state, command.id);
      const map = ctx.state.maps[command.id];
      const entity = ctx.state.entities[command.id];
      if (!locks || (!map && (!entity || entity.kind === "activity"))) {
        return reject("unknownRef", `unknown id ${command.id}`);
      }
      const bucket = map ? "maps" : "entities";
      const skipped = new Set(skippedNarrativeFields(locks));
      for (const field of command.skipped ?? []) {
        skipped.add(field);
      }

      if (command.name !== undefined && locks.name === "open" && command.flag !== "nameCollision") {
        const name = command.name.trim();
        if (name.length < 1 || name.length > NAME_MAX) {
          return reject("schema", "name must be 1 to 60 characters");
        }
        if (rejectedDetailName(ctx.state, name)) {
          return reject("invariant", "name must be a short proper noun, never an id");
        }
        const lint = notesLint(name);
        if (lint.length > 0) {
          return reject("invariant", lint[0] ?? "stat-like number");
        }
        const taken = collidingNames(ctx.state, command.id, name);
        if (taken.length > 0) {
          return reject("invariant", `name collides with ${taken.join(", ")}`);
        }
        writer.set([bucket, command.id, "name"], name);
      }

      if (command.description !== undefined && locks.description === "open") {
        const description = command.description;
        if (description.length > DESCRIPTION_MAX) {
          return reject("schema", "description must be at most 800 characters");
        }
        const lint = notesLint(description);
        if (lint.length > 0) {
          return reject("invariant", lint[0] ?? "stat-like number");
        }
        writer.set([bucket, command.id, "description"], description);
      }

      writer.set(
        [bucket, command.id, "detailReview"],
        detailReview({
          reason: command.reason,
          model: command.model,
          attempt: command.attempt,
          flag: command.flag,
          skipped: [...skipped],
          failures: command.failures,
        }),
      );

      if (map) {
        const updated = writer.working.maps[command.id];
        const checked = validateMapNode(updated);
        if (!checked.ok) {
          return reject("schema", checked.detail);
        }
        writer.set(["maps", command.id], checked.map);
      } else if (entity) {
        const updated = writer.working.entities[command.id];
        const checked = validateEntity(updated);
        if (!checked.ok) {
          return reject("schema", checked.detail);
        }
        writer.set(["entities", command.id], checked.entity);
      }

      const perceiver = map
        ? command.id
        : entity && entity.location.kind === "map"
          ? entity.location.mapId
          : ctx.state.worldMapId;
      return { perceiverMapIds: [perceiver], type: "fillDetails", payload: command };
    }),
});
