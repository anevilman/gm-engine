import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { ServerDownSchema } from "../protocol.ts";
import { hasAttribute, isCreature } from "../location.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, CreatureFields, EffectInstance, Entity, WorldState } from "../types.ts";
import { findSeed } from "./scripted-seed.ts";
import { seedRng } from "./rng.ts";
import {
  createEngineTrace,
  engineTracesCreated,
  resetEngineTracesCreated,
  resetTraceProbe,
  TraceEntrySchema,
  traceProbe,
} from "../trace.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const SWORD = {
  id: "longsword",
  name: "Longsword",
  kind: "melee" as const,
  attackBonus: 7,
  damage: [{ dice: "1d8", type: "slashing" }],
  traits: [] as string[],
};

function statusBonus(id: string, slug: string, value: number): EffectInstance {
  return {
    id,
    slug,
    kind: "other",
    duration: { kind: "unlimited" },
    hooks: [{ kind: "modifier", mod: { slug, type: "status", selector: "attack-roll", value } }],
  };
}

function creature(id: string, extra: Partial<CreatureFields> & { kind?: "pc" | "creature" } = {}): Entity {
  return {
    id,
    name: id,
    kind: extra.kind ?? "creature",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: extra.ac ?? 16,
      hp: extra.hp ?? { current: 40, temp: 0, max: 40 },
      perception: 2,
      saves: extra.saves ?? { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: extra.strikes ?? [SWORD],
      effects: extra.effects ?? [],
    },
  };
}

function strikeState(seed: string): WorldState {
  const state = initialWorldState("camp", "Trace");
  state.rng = seedRng(seed);
  state.entities["ent_f"] = creature("ent_f", {
    kind: "pc",
    effects: [statusBonus("eff_s1", "status-plus-1", 1), statusBonus("eff_s2", "status-plus-2", 2)],
  });
  state.entities["ent_g"] = creature("ent_g", { ac: 16 });
  return state;
}

function payloads(result: CommandResult): unknown {
  if (!result.ok) {
    return { ok: false, reason: result.reason, detail: result.detail };
  }
  return result.events.map((event) => ({
    type: event.command.type,
    payload: event.command.payload,
    dice: event.dice,
    patches: event.patches,
  }));
}

function mustOk(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

describe("engine trace", () => {
  test("a Strike records steps, hooks, stacking, and the attack roll, and a missing tracer does no trace work", () => {
    const seed = findSeed([{ sides: 20, face: 10 }, { sides: 8, face: 4 }]);
    const command = env({ kind: "startActivity", activity: "strike", actor: "ent_f", targets: ["ent_g"] }, "strike");
    resetTraceProbe();
    resetEngineTracesCreated();
    const plain = mustOk(execute(clone(strikeState(seed)), clone(command)));
    expect(traceProbe).toEqual({ work: 0, summarize: 0, compact: 0 });
    expect(engineTracesCreated()).toBe(0);

    const collector = createEngineTrace();
    const traced = mustOk(execute(clone(strikeState(seed)), clone(command), { trace: collector.trace }));
    expect(engineTracesCreated()).toBe(1);
    expect(traceProbe.work).toBeGreaterThan(0);
    for (const entry of collector.entries) {
      expect(TraceEntrySchema.safeParse(entry).success).toBe(true);
    }
    expect(
      ServerDownSchema.safeParse({
        type: "trace",
        commandId: "strike",
        source: "player",
        ok: true,
        entries: collector.entries,
      }).success,
    ).toBe(true);

    expect(collector.entries.some((entry) => entry.kind === "step" && entry.step === "attackRoll")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "hook" && entry.matched)).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "hook" && !entry.matched)).toBe(true);
    const mods = collector.entries.find(
      (entry) => entry.kind === "modifiers" && entry.stat === "attack:longsword" && entry.suppressed.length > 0,
    );
    expect(mods?.kind).toBe("modifiers");
    if (mods?.kind === "modifiers") {
      expect(mods.total).toBe(9);
      expect(mods.applied).toEqual([{ slug: "status-plus-2", type: "status", value: 2 }]);
      expect(mods.suppressed).toEqual([{ slug: "status-plus-1", type: "status", value: 1, why: "stacking" }]);
    }
    const attack = collector.entries.find((entry) => entry.kind === "roll" && entry.formula.startsWith("1d20"));
    expect(attack).toMatchObject({ kind: "roll", faces: [10], total: 19, dc: 16, degree: "success" });
    expect(canonicalJson(traced.state)).toBe(canonicalJson(plain.state));
    // Queue entry ids use a process-wide counter, so two runs differ only in `_qN`.
    const stable = (result: CommandResult) => canonicalJson(payloads(result)).replace(/_q\d+/g, "_q");
    expect(stable(traced)).toBe(stable(plain));
  });

  test("a prone Stride records forbid and the rejection and writes nothing", () => {
    const made = mustOk(
      execute(
        initialWorldState("camp", "Prone"),
        env(
          {
            kind: "createMap",
            parentId: "world",
            name: "Pit",
            mapKind: "battlemap",
            grid: { cols: 12, rows: 8, squareFt: 5, blocked: [] },
          },
          "pit",
        ),
      ),
    );
    const spawned = mustOk(
      execute(
        made.state,
        env(
          {
            kind: "spawnEntity",
            from: { templateId: "fighter" },
            at: { kind: "map", mapId: "map_pit", at: { x: 0, y: 0 } },
            name: "Fighter",
          },
          "f",
        ),
      ),
    );
    const dropped = mustOk(
      execute(spawned.state, env({ kind: "startActivity", activity: "drop-prone", actor: "ent_f", targets: [] }, "down")),
    );
    const fighter = dropped.state.entities["ent_f"];
    expect(fighter && isCreature(fighter) && hasAttribute(fighter, "prone")).toBe(true);
    const before = canonicalJson(dropped.state);
    const version = dropped.state.version;
    const collector = createEngineTrace();
    const denied = execute(
      dropped.state,
      env({ kind: "startActivity", activity: "stride", actor: "ent_f", targets: [], params: { x: 1, y: 0 } }, "stride"),
      { trace: collector.trace },
    );
    expect(denied.ok).toBe(false);
    expect(collector.entries.some((entry) => entry.kind === "before" && entry.op === "forbid" && entry.outcome === "prone")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "reject" && entry.reason === "invariant" && entry.detail === "prone")).toBe(true);
    expect(collector.entries.some((entry) => entry.kind === "activity" && entry.phase === "start")).toBe(false);
    expect(dropped.state.version).toBe(version);
    expect(canonicalJson(dropped.state)).toBe(before);
    for (const entry of collector.entries) {
      expect(TraceEntrySchema.safeParse(entry).success).toBe(true);
    }
  });
});
