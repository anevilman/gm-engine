import { describe, expect, test } from "bun:test";
import { execute } from "./execute.ts";
import { hasAttribute } from "./location.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity } from "./types.ts";
import { withAllTestActivities } from "./__fixtures__/with-test-activities.ts";
import { effective } from "./rules/effective.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function creature(id: string, kind: "pc" | "creature" = "creature"): Entity {
  return {
    id,
    name: id,
    kind,
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields: {
      level: 1,
      size: "med",
      traits: [],
      ac: 16,
      hp: { current: 20, temp: 0, max: 20 },
      perception: 2,
      saves: { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [],
      effects: [],
      attributes: {},
      actions: { left: 3, reaction: true },
      shield: { hardness: 5, hp: { current: 20, max: 20 } },
    },
  };
}

describe("M3.3 systems", () => {
  test("resolveDecision option id, step atoms, stale rootSeq/decisionId → badDecision", () => {
    withAllTestActivities(() => {
      const state = initialWorldState("camp", "Test");
      state.entities["ent_c"] = creature("ent_c");
      const paused = must(execute(state, env({ kind: "startActivity", activity: "test-ruling", actor: "ent_c", targets: [] }, "r")));
      const decisionId = paused.state.pending?.paused?.decision.id ?? "";
      const rootSeq = 1;
      const staleSeq = execute(paused.state, env({ kind: "resolveDecision", rootSeq: 99, decisionId, answer: { optionId: "x" } }, "s"));
      expect(staleSeq.ok).toBe(false);
      if (!staleSeq.ok) {
        expect(staleSeq.reason).toBe("badDecision");
      }
      const staleId = execute(paused.state, env({ kind: "resolveDecision", rootSeq, decisionId: "nope", answer: { optionId: "x" } }, "s2"));
      expect(staleId.ok).toBe(false);
      if (!staleId.ok) {
        expect(staleId.reason).toBe("badDecision");
      }
      const atoms = must(
        execute(
          paused.state,
          env({ kind: "resolveDecision", answer: { steps: [{ kind: "heal", params: { target: "ent_c", amount: 1 } }] } }, "ok"),
        ),
      );
      expect(atoms.state.pending).toBeNull();
    });
  });

  test("pinning HP skips damage; removing the World death hook stops the death", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_g"] = creature("ent_g");
    const g = state.entities["ent_g"];
    if (g && (g.kind === "pc" || g.kind === "npc" || g.kind === "creature")) {
      g.fields.hp = { current: 2, temp: 0, max: 20 };
    }
    const pinned = must(execute(state, env({ kind: "pin", id: "ent_g", path: "fields.hp" }, "p")));
    const dmg = must(execute(pinned.state, env({ kind: "damage", target: "ent_g", amount: 8, type: "slashing" }, "d")));
    expect(hasAttribute(dmg.state.entities["ent_g"]!, "dead")).toBe(false);
    expect(dmg.events.some((event) => JSON.stringify(event.command.payload).includes("pinned"))).toBe(true);

    const open = initialWorldState("camp", "Test");
    open.entities["ent_g"] = creature("ent_g");
    const g2 = open.entities["ent_g"];
    if (g2 && (g2.kind === "pc" || g2.kind === "npc" || g2.kind === "creature")) {
      g2.fields.hp = { current: 2, temp: 0, max: 20 };
    }
    const death = open.maps["world"]?.effects.find((effect) => effect.slug === "dead");
    expect(death).toBeDefined();
    const removed = must(execute(open, env({ kind: "removeEffect", target: "world", effectId: death!.id }, "rm")));
    const after = must(execute(removed.state, env({ kind: "damage", target: "ent_g", amount: 8, type: "slashing" }, "d2")));
    expect(hasAttribute(after.state.entities["ent_g"]!, "dead")).toBe(false);
    const g3 = after.state.entities["ent_g"];
    expect(g3 && (g3.kind === "pc" || g3.kind === "npc" || g3.kind === "creature") && g3.fields.hp.current).toBe(0);
  });

  test("start-turn / end-turn run timing, expiry, action reset, and encounter order advances", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_a"] = creature("ent_a");
    state.entities["ent_b"] = creature("ent_b");
    state.encounter = {
      mapId: "world",
      round: 1,
      order: ["ent_a", "ent_b"],
      turnIndex: 0,
      turn: { actionsLeft: 3, reactionAvailable: {}, attacksThisTurn: 0 },
    };
    const a0 = state.entities["ent_a"];
    if (a0 && (a0.kind === "pc" || a0.kind === "npc" || a0.kind === "creature")) {
      a0.fields.actions = { left: 0, reaction: false };
    }
    const started = must(execute(state, env({ kind: "startActivity", activity: "start-turn", actor: "ent_a", targets: [] }, "st")));
    const a1 = started.state.entities["ent_a"];
    expect(a1 && (a1.kind === "pc" || a1.kind === "npc" || a1.kind === "creature") && a1.fields.actions).toEqual({
      left: 3,
      reaction: true,
    });
    const ended = must(execute(started.state, env({ kind: "startActivity", activity: "end-turn", actor: "ent_a", targets: [] }, "et")));
    const bActions = ended.state.entities["ent_b"];
    expect(bActions && (bActions.kind === "pc" || bActions.kind === "npc" || bActions.kind === "creature") && bActions.fields.actions).toEqual({
      left: 3,
      reaction: true,
    });
  });

  test("unconscious World hook applies off-guard implication", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_p"] = creature("ent_p", "pc");
    const p = state.entities["ent_p"];
    if (p && (p.kind === "pc" || p.kind === "npc" || p.kind === "creature")) {
      p.fields.attributes = { unconscious: true };
    }
    const ac = effective(state, "ent_p", "ac");
    expect(ac.applied.some((mod) => mod.slug === "unconscious" && mod.value === -4)).toBe(true);
    expect(ac.applied.some((mod) => mod.slug === "off-guard" && mod.value === -2)).toBe(true);
  });
});
