import { useGeneratorCatalog } from "../generators/catalog.ts";
import { beginActivity, runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";
import { resolveMap } from "./slash-default.ts";

export default defineCommand({
  kind: "runGenerator",
  slash: {
    usage: "/runGenerator <generatorId> [parentMapId]",
    parse: (tokens, state) => {
      const generatorId = tokens[0];
      if (!generatorId) {
        return { ok: false, detail: "missing generator id" };
      }
      const parentTok = tokens[1];
      if (!parentTok) {
        return { ok: true, command: { kind: "runGenerator", generatorId } };
      }
      const map = resolveMap(state, parentTok);
      if (!map.ok) {
        return map;
      }
      return { ok: true, command: { kind: "runGenerator", generatorId, parentMapId: map.id } };
    },
  },
  run: (ctx) => {
    const catalog = ctx.generators;
    if (!catalog) {
      return reject("unknownRef", "no generator catalog");
    }
    const command = ctx.command;
    if (!catalog.tables.has(command.generatorId)) {
      return reject("unknownRef", `unknown generator ${command.generatorId}`);
    }
    const parent = command.parentMapId ?? ctx.state.worldMapId;
    if (!ctx.state.maps[parent]) {
      return reject("unknownRef", `unknown parent map ${parent}`);
    }
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    return useGeneratorCatalog(catalog, () => {
      const begun = beginActivity(
        session,
        stampRoot(
          {
            actor: parent,
            rootSeq,
            wrapRoot: {
              type: "runGenerator",
              payload: command,
              perceiverMapIds: unique([parent]),
              actorEntityId: parent,
            },
          },
          ctx.env,
          ctx.authority,
        ),
        {
          kind: "generate",
          actor: parent,
          targets: [],
          params: {
            generatorId: command.generatorId,
            depth: 0,
            hostKind: "map",
            hostId: parent,
          },
        },
      );
      if (!begun.ok) {
        return reject(begun.reason, begun.detail);
      }
      const halt = runQueue(session, stampRoot({ actor: parent, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
      return finishQueue(ctx.state, session, halt, ctx.visibility);
    });
  },
});
