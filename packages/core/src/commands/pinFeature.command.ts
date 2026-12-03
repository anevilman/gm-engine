import { featuresPath, lookupFeatureHost } from "../features.ts";
import { reject, runPatches, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "pinFeature",
  slash: {
    usage: "/pinFeature <id> <featureId>",
    parse: (tokens, state) => {
      const idTok = tokens[0];
      const featureId = tokens[1];
      if (!idTok || !featureId || tokens.length !== 2) {
        return { ok: false, detail: "usage: /pinFeature <id> <featureId>" };
      }
      const host = resolveBearer(state, idTok);
      if (!host.ok) {
        return host;
      }
      return { ok: true, command: { kind: "pinFeature", id: host.id, featureId } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const found = lookupFeatureHost(writer.working, command.id);
      if (!found.ok) {
        return reject(found.reason, found.detail);
      }
      const index = found.host.features.findIndex((feature) => feature.id === command.featureId);
      const current = found.host.features[index];
      if (!current) {
        return reject("unknownRef", `unknown feature ${command.featureId}`);
      }
      if (current.pinned !== true) {
        const features = found.host.features.slice();
        features[index] = { ...current, pinned: true };
        writer.set(featuresPath(found.host.kind, found.host.id), features);
      }
      return { perceiverMapIds: targetPerceivers(ctx.state, command.id), type: "pinFeature", payload: command };
    }),
});
