import { defineCommand } from "./command-def.ts";
import { launchActivity } from "./activity-command.ts";
import { resolveEntity } from "./slash-default.ts";

export default defineCommand({
  kind: "startActivity",
  slash: {
    usage: "/startActivity <activityKind> <actor> <targets...>",
    parse: (tokens, state) => {
      const kindTok = tokens[0];
      const actorTok = tokens[1];
      if (!kindTok || !actorTok) {
        return { ok: false, detail: "missing activity or actor" };
      }
      if (kindTok === "command") {
        return { ok: false, detail: "command is not an activity kind" };
      }
      const actor = resolveEntity(state, actorTok);
      if (!actor.ok) {
        return actor;
      }
      const targets: string[] = [];
      const params: Record<string, unknown> = {};
      for (const tok of tokens.slice(2)) {
        const eq = tok.indexOf("=");
        if (eq > 0 && !tok.startsWith("{")) {
          const key = tok.slice(0, eq);
          const raw = tok.slice(eq + 1);
          params[key] = /^-?\d+$/.test(raw) ? Number(raw) : raw;
          continue;
        }
        const target = resolveEntity(state, tok);
        if (!target.ok) {
          return target;
        }
        targets.push(target.entity.id);
      }
      return {
        ok: true,
        command: {
          kind: "startActivity",
          activity: kindTok,
          actor: actor.entity.id,
          targets,
          ...(Object.keys(params).length > 0 ? { params } : {}),
        },
      };
    },
  },
  run: (ctx) => {
    const command = ctx.command;
    return launchActivity(ctx, {
      kind: command.activity,
      actor: command.actor,
      targets: command.targets,
      params: command.params,
      wrapType: "startActivity",
      wrapPayload: command,
    });
  },
});
