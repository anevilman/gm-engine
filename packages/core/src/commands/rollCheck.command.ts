import { resolveMapId } from "../location.ts";
import { degreeOf } from "../rules/check.ts";
import { effective } from "../rules/effective.ts";
import { int } from "../rules/rng.ts";
import { formatD20Formula } from "../rules/rolls.ts";
import { creatureOf, reject, runPatches, WORLD_MAP_ID } from "../runtime.ts";
import type { Modifier, RollRecord, Selector } from "../types.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

function selectorForStat(stat: string): Selector {
  if (stat === "ac" || stat === "perception" || stat === "fortitude" || stat === "reflex" || stat === "will" || stat === "speed") {
    return stat;
  }
  if (stat.startsWith("skill:")) {
    return stat as Selector;
  }
  if (stat.startsWith("attack:")) {
    return "attack-roll";
  }
  if (stat.startsWith("dc:")) {
    return selectorForStat(stat.slice(3));
  }
  return "all-checks";
}

export default defineCommand({
  kind: "rollCheck",
  slash: {
    usage: "/rollCheck <entity> <stat> [dc N]",
    parse: (tokens, state) => {
      const entityTok = tokens[0];
      const stat = tokens[1];
      if (!entityTok || !stat) {
        return { ok: false, detail: "missing entity or stat" };
      }
      const who = resolveEntity(state, entityTok);
      if (!who.ok) {
        return who;
      }
      let dc: number | undefined;
      let restStart = 2;
      if (tokens[2]?.toLowerCase() === "dc") {
        const n = Number(tokens[3]);
        if (!Number.isFinite(n)) {
          return { ok: false, detail: "dc must be a number" };
        }
        dc = n;
        restStart = 4;
      } else if (tokens[2] !== undefined && /^-?\d+(\.\d+)?$/.test(tokens[2])) {
        dc = Number(tokens[2]);
        restStart = 3;
      }
      const label = tokens.slice(restStart).join(" ").trim();
      return {
        ok: true,
        command: {
          kind: "rollCheck",
          entity: who.entity.id,
          stat,
          ...(dc !== undefined ? { dc } : {}),
          ...(label.length > 0 ? { label } : {}),
        },
      };
    },
  },
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const entity = creatureOf(ctx.state, command.entity);
      if (!ctx.state.entities[command.entity]) {
        return reject("unknownRef", `unknown entity ${command.entity}`);
      }
      if (!entity) {
        return reject("invariant", `entity ${command.entity} has no stats`);
      }
      const eff = effective(ctx.state, command.entity, command.stat);
      const step = int(writer.working.rng, 20);
      writer.set(["rng"], step.rng);
      const face = step.value;
      const total = face + eff.value;
      const selector = selectorForStat(command.stat);
      const modifiers: Modifier[] = [
        { slug: "base", type: "untyped", selector, value: eff.base, source: "base" },
        ...eff.applied.map((mod) => ({ slug: mod.slug, type: mod.type, selector, value: mod.value, source: mod.from })),
      ];
      const record: RollRecord = { formula: formatD20Formula(eff.value), faces: [face], modifiers, total };
      if (command.label !== undefined) {
        record.label = command.label;
      }
      if (command.dc !== undefined) {
        record.dc = command.dc;
        record.degree = degreeOf(total, command.dc, face);
      }
      writer.setDice([record]);
      return {
        perceiverMapIds: [resolveMapId(ctx.state, command.entity) ?? WORLD_MAP_ID],
        actorEntityId: command.entity,
        type: "rollCheck",
        payload: { kind: "checkRolled", by: command.entity, stat: command.stat, roll: record },
      };
    }),
});
