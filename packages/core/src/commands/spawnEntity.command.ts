import { resolveMapId, validateLocation } from "../location.ts";
import { controllerFor, reject, runPatches, unique } from "../runtime.ts";
import { materializeFreeform } from "../state.ts";
import { creatureFromTemplate, latestTemplate, shippedTemplates } from "../templates.ts";
import { defineCommand } from "./command-def.ts";
import { defaultParse, resolveMap } from "./slash-default.ts";

export default defineCommand({
  kind: "spawnEntity",
  slash: {
    usage: "/spawnEntity <templateId> <map> [x=N] [y=N] [name=Name] [side=Side]",
    parse: (tokens, state) => {
      if (tokens.length === 0) {
        return { ok: false, detail: "need a template" };
      }
      if (tokens.some((token) => token.startsWith("from=") || token.startsWith("{"))) {
        return defaultParse("spawnEntity")(tokens, state);
      }
      const templateId = tokens[0];
      const mapTok = tokens[1];
      if (!templateId || !mapTok) {
        return { ok: false, detail: "need a template and a map" };
      }
      const map = resolveMap(state, mapTok);
      if (!map.ok) {
        return map;
      }
      let x: number | undefined;
      let y: number | undefined;
      let name: string | undefined;
      let side: string | undefined;
      for (const token of tokens.slice(2)) {
        const eq = token.indexOf("=");
        if (eq <= 0) {
          return { ok: false, detail: `expected key=value, got ${token}` };
        }
        const key = token.slice(0, eq);
        const raw = token.slice(eq + 1);
        if (key === "x" || key === "y") {
          if (!/^-?\d+$/.test(raw)) {
            return { ok: false, detail: `${key} must be an integer` };
          }
          if (key === "x") {
            x = Number(raw);
          } else {
            y = Number(raw);
          }
        } else if (key === "name") {
          name = raw;
        } else if (key === "side") {
          side = raw;
        } else {
          return { ok: false, detail: `unknown field ${key}` };
        }
      }
      if ((x === undefined) !== (y === undefined)) {
        return { ok: false, detail: "x and y are set together" };
      }
      const at = x !== undefined && y !== undefined ? { kind: "map" as const, mapId: map.id, at: { x, y } } : { kind: "map" as const, mapId: map.id };
      return {
        ok: true,
        command: {
          kind: "spawnEntity",
          from: { templateId },
          at,
          ...(name ? { name } : {}),
          ...(side ? { side } : {}),
        },
      };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const id = `ent_${ctx.env.cmdId}`;
      if (ctx.state.entities[id]) {
        return reject("invariant", `entity ${id} already exists`);
      }
      const where = validateLocation(ctx.state, command.at, id);
      if (where) {
        return reject(where.reason, where.detail);
      }
      let built: { ok: true; entity: import("../types.ts").Entity } | { ok: false; detail: string };
      if ("freeform" in command.from) {
        built = materializeFreeform(command.from.freeform, id, command.at, controllerFor(ctx.env.actor), command.name);
        if (!built.ok) {
          return reject("schema", built.detail);
        }
      } else {
        const row = latestTemplate(command.from.templateId, ctx.templates ?? shippedTemplates());
        if (!row) {
          return reject("unknownRef", `unknown template ${command.from.templateId}`);
        }
        built = creatureFromTemplate(row, {
          id,
          at: command.at,
          controller: controllerFor(ctx.env.actor),
          ...(command.name ? { name: command.name } : {}),
          ...(command.side ? { side: command.side } : {}),
        });
        if (!built.ok) {
          return reject("schema", built.detail);
        }
      }
      const visibility = command.generated === true ? "gm" : (command.visibility ?? built.entity.visibility ?? "all");
      const entity = {
        ...built.entity,
        prompt: command.prompt ?? built.entity.prompt ?? "",
        description: command.description ?? built.entity.description ?? "",
        generationTags: command.generationTags ?? built.entity.generationTags ?? [],
        visibility,
      };
      writer.set(["entities", id], entity);
      const map = resolveMapId(writer.working, id);
      return { perceiverMapIds: unique([map]), actorEntityId: id, type: "spawnEntity", payload: command };
    }),
});
