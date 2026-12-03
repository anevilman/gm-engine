import type { DraftWriter } from "../draft.ts";
import { featuresPath, lookupFeatureHost } from "../features.ts";
import { reject, runPatches, targetPerceivers } from "../runtime.ts";
import type { FeatureAttribute } from "../types.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

function writeFeatures(writer: DraftWriter, kind: "map" | "entity", id: string, features: FeatureAttribute[]): void {
  if (features.length === 0) {
    writer.del(featuresPath(kind, id));
    return;
  }
  writer.set(featuresPath(kind, id), features);
}

export default defineCommand({
  kind: "removeFeature",
  slash: {
    usage: "/removeFeature <id> <featureId>",
    parse: (tokens, state) => {
      const idTok = tokens[0];
      const featureId = tokens[1];
      if (!idTok || !featureId || tokens.length !== 2) {
        return { ok: false, detail: "usage: /removeFeature <id> <featureId>" };
      }
      const host = resolveBearer(state, idTok);
      if (!host.ok) {
        return host;
      }
      return { ok: true, command: { kind: "removeFeature", id: host.id, featureId } };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const found = lookupFeatureHost(writer.working, command.id);
      if (!found.ok) {
        return reject(found.reason, found.detail);
      }
      if (!found.host.features.some((feature) => feature.id === command.featureId)) {
        return reject("unknownRef", `unknown feature ${command.featureId}`);
      }
      writeFeatures(
        writer,
        found.host.kind,
        found.host.id,
        found.host.features.filter((feature) => feature.id !== command.featureId),
      );
      return { perceiverMapIds: targetPerceivers(ctx.state, command.id), type: "removeFeature", payload: command };
    }),
});
