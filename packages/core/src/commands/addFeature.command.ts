import { featuresPath, lookupFeatureHost, nextFeatureId } from "../features.ts";
import { reject, runPatches, targetPerceivers } from "../runtime.ts";
import type { FeatureAttribute } from "../types.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "addFeature",
  slash: {
    usage: "/addFeature <id> <name> <value> [tags]",
    parse: (tokens, state) => {
      const idTok = tokens[0];
      const name = tokens[1];
      const value = tokens[2];
      if (!idTok || !name || value === undefined) {
        return { ok: false, detail: "usage: /addFeature <id> <name> <value> [tags]" };
      }
      const host = resolveBearer(state, idTok);
      if (!host.ok) {
        return host;
      }
      const tags = tokens
        .slice(3)
        .join(" ")
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);
      return {
        ok: true,
        command: { kind: "addFeature", id: host.id, name, value, ...(tags.length > 0 ? { tags } : {}) },
      };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const found = lookupFeatureHost(writer.working, command.id);
      if (!found.ok) {
        return reject(found.reason, found.detail);
      }
      const feature: FeatureAttribute = {
        id: nextFeatureId(writer.working),
        name: command.name,
        value: command.value,
        tags: command.tags ?? [],
        pinned: true,
      };
      writer.set(featuresPath(found.host.kind, found.host.id), [...found.host.features, feature]);
      return {
        perceiverMapIds: targetPerceivers(ctx.state, command.id),
        type: "addFeature",
        payload: { ...command, featureId: feature.id },
      };
    }),
});
