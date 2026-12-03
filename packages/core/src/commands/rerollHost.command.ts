import { useGeneratorCatalog } from "../generators/catalog.ts";
import { rerollHostFeatures } from "../generators/runner.ts";
import { lookupFeatureHost } from "../features.ts";
import { reject, runPatches, targetPerceivers } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveBearer } from "./slash-default.ts";

export default defineCommand({
  kind: "rerollHost",
  slash: {
    usage: "/rerollHost <id>",
    parse: (tokens, state) => {
      const idTok = tokens[0];
      if (!idTok || tokens.length !== 1) {
        return { ok: false, detail: "usage: /rerollHost <id>" };
      }
      const host = resolveBearer(state, idTok);
      if (!host.ok) {
        return host;
      }
      return { ok: true, command: { kind: "rerollHost", id: host.id } };
    },
  },
  run: (ctx) => {
    const catalog = ctx.generators;
    if (!catalog) {
      return reject("unknownRef", "no generator catalog");
    }
    return runPatches(ctx, (writer) =>
      useGeneratorCatalog(catalog, () => {
        const command = ctx.command;
        const found = lookupFeatureHost(writer.working, command.id);
        if (!found.ok) {
          return reject(found.reason, found.detail);
        }
        const rolled = rerollHostFeatures(writer, { kind: found.host.kind, id: found.host.id });
        if (!rolled.ok) {
          return reject(rolled.reason, rolled.detail);
        }
        return { perceiverMapIds: targetPerceivers(ctx.state, command.id), type: "rerollHost", payload: command };
      }),
    );
  },
});
