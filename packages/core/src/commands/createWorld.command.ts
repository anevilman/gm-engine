import { useGeneratorCatalog, usePlacedRoot } from "../generators/catalog.ts";
import { claimGeneratedRoot, listWorldGenerators } from "../generators/world-catalog.ts";
import { seedRng } from "../rules/rng.ts";
import { beginActivity, runQueue } from "../rules/runner.ts";
import { finishQueue, reject, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

/**
 * Roll one world generator and point `campaign.worldMapId` at the map it produced.
 * An optional seed replaces `WorldState.rng` before the first roll. The same seed
 * and catalog rebuild the same tree. `runGenerator` still does not change the root.
 */
export default defineCommand({
  kind: "createWorld",
  slash: {
    usage: "/createWorld <generatorId> [seed]",
    parse: (tokens) => {
      const generatorId = tokens[0];
      if (!generatorId) {
        return { ok: false, detail: "missing generator id" };
      }
      const seed = tokens.slice(1).join(" ");
      if (!seed) {
        return { ok: true, command: { kind: "createWorld", generatorId } };
      }
      return { ok: true, command: { kind: "createWorld", generatorId, seed } };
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
    if (!listWorldGenerators(catalog).some((row) => row.id === command.generatorId)) {
      return reject("invariant", "not a world generator");
    }
    const parent = ctx.state.worldMapId;
    if (!ctx.state.maps[parent]) {
      return reject("unknownRef", `unknown parent map ${parent}`);
    }
    const seed = command.seed;
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    return useGeneratorCatalog(catalog, () =>
      usePlacedRoot(claimGeneratedRoot, () => {
        const begun = beginActivity(
          session,
          stampRoot(
            {
              actor: parent,
              rootSeq,
              ...(seed
                ? {
                    beforeRoot: (writer: { set: (path: (string | number)[], value: unknown) => void }) => {
                      writer.set(["rng"], seedRng(seed));
                    },
                  }
                : {}),
              wrapRoot: {
                type: "createWorld",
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
              attach: "unparented",
            },
          },
        );
        if (!begun.ok) {
          return reject(begun.reason, begun.detail);
        }
        const halt = runQueue(session, stampRoot({ actor: parent, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority));
        return finishQueue(ctx.state, session, halt, ctx.visibility);
      }),
    );
  },
});
