import { featuresPath, lookupFeatureHost } from "../features.ts";
import { reject, runPatches, targetPerceivers } from "../runtime.ts";
import type { FeatureAttribute } from "../types.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "editFeature",
  slash: {
    usage: "/editFeature <id> <featureId> <value>",
    parse: (tokens, state) => {
      const idTok = tokens[0];
      const featureId = tokens[1];
      const value = tokens[2];
      if (!idTok || !featureId || value === undefined) {
        return { ok: false, detail: "usage: /editFeature <id> <featureId> <value>" };
      }
      const host = resolveBearer(state, idTok);
      if (!host.ok) {
        return host;
      }
      return { ok: true, command: { kind: "editFeature", id: host.id, featureId, value } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      if (command.name === undefined && command.value === undefined && command.tags === undefined) {
        return reject("schema", "edit needs a name, value, or tags");
      }
      const found = lookupFeatureHost(writer.working, command.id);
      if (!found.ok) {
        return reject(found.reason, found.detail);
      }
      const index = found.host.features.findIndex((feature) => feature.id === command.featureId);
      const current = found.host.features[index];
      if (!current) {
        return reject("unknownRef", `unknown feature ${command.featureId}`);
      }
      const next: FeatureAttribute = {
        ...current,
        ...(command.name !== undefined ? { name: command.name } : {}),
        ...(command.tags !== undefined ? { tags: [...command.tags] } : {}),
        ...(command.value !== undefined ? { value: command.value, pinned: true as const } : {}),
      };
      const features = found.host.features.slice();
      features[index] = next;
      writer.set(featuresPath(found.host.kind, found.host.id), features);
      return { perceiverMapIds: targetPerceivers(ctx.state, command.id), type: "editFeature", payload: command };
    }),
});
