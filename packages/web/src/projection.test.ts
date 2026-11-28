import { describe, expect, test } from "bun:test";
import "../../core/src/registry.generated.ts";
import { execute } from "../../core/src/execute.ts";
import { initialWorldState } from "../../core/src/state.ts";
import { seedRng } from "../../core/src/rules/rng.ts";
import { findSeed } from "../../core/src/rules/scripted-seed.ts";
import type { Command, CommandEnvelope, CommandResult, WorldState } from "../../core/src/types.ts";
import { projectFeed } from "./projection.ts";
import type { WireEvent } from "./model.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function run(state: WorldState, command: Command, cmdId: string) {
  return must(execute(state, env(command, cmdId)));
}

function seed(state: WorldState, sequence: { sides: number; face: number }[]): WorldState {
  return { ...state, rng: seedRng(findSeed(sequence)) };
}

function spawn(state: WorldState, cmdId: string, mapId: string, opts: { x?: number; y?: number; name?: string; side?: string } = {}) {
  const at =
    opts.x !== undefined && opts.y !== undefined
      ? { kind: "map" as const, mapId, at: { x: opts.x, y: opts.y } }
      : { kind: "map" as const, mapId };
  const next = run(
    state,
    {
      kind: "spawnEntity",
      from: { templateId: "goblin-warrior" },
      at,
      ...(opts.name ? { name: opts.name } : {}),
      ...(opts.side ? { side: opts.side } : {}),
    },
    cmdId,
  );
  return { state: next.state, id: `ent_${cmdId}`, events: next.events };
}

function asWire(events: { seq: number }[]): WireEvent[] {
  return events as unknown as WireEvent[];
}

describe("chat projection", () => {
  test("plumbing commands (createMap, spawnEntity) are not chat lines", () => {
    const state = initialWorldState("c", "t");
    const map = run(
      state,
      { kind: "createMap", parentMapId: "world", name: "Pit", mapKind: "battlemap", grid: { cols: 4, rows: 4, squareFt: 5, blocked: [] } } as never,
      "mk1",
    );
    const spawned = spawn(map.state, "sp1", Object.keys(map.state.maps).find((id) => id !== "world")!);
    const items = projectFeed(asWire([...map.events, ...spawned.events]), spawned.state as never);
    expect(items).toEqual([]);
  });

  test("say + narrate", () => {
    const state = initialWorldState("c", "t");
    const said = run(state, { kind: "say", speaker: "gm", text: "hello table" }, "say1");
    const narrated = run(said.state, { kind: "narrate", text: "The door creaks." }, "nar1");
    const items = projectFeed(asWire([...said.events, ...narrated.events]), narrated.state as never);
    expect(items.filter((item) => item.kind === "say" || item.kind === "narrate")).toMatchInlineSnapshot(`
      [
        {
          "authority": "player",
          "id": "e1",
          "kind": "say",
          "seq": 1,
          "source": "player",
          "speaker": "GM",
          "text": "hello table",
        },
        {
          "authority": "player",
          "id": "e2",
          "kind": "narrate",
          "seq": 2,
          "source": "player",
          "text": "The door creaks.",
        },
      ]
    `);
  });

  test("hit strike with MAP showing the modifier breakdown", () => {
    const a = spawn(initialWorldState("c", "t"), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const seeded = seed(b.state, [
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
      { sides: 20, face: 15 },
      { sides: 6, face: 1 },
    ]);
    const first = run(seeded, { kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "dogslicer" } }, "h1");
    const second = run(first.state, { kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "dogslicer" } }, "h2");
    const items = projectFeed(asWire(second.events), second.state as never);
    const roll = items.find((item) => item.kind === "roll");
    expect(roll?.kind).toBe("roll");
    if (roll?.kind === "roll") {
      expect(roll.formula).toBe("1d20+3");
      expect(roll.degree).toBe("success");
      expect(roll.why.some((mod) => mod.slug === "multiple-attack-penalty" && mod.value === -4)).toBe(true);
      expect(roll.damage?.type).toBe("slashing");
    }
    expect(roll).toMatchInlineSnapshot(`
      {
        "authority": "engine",
        "damage": {
          "amount": 1,
          "type": "slashing",
        },
        "degree": "success",
        "faces": [
          15,
        ],
        "formula": "1d20+3",
        "hp": {
          "after": 4,
          "before": 5,
        },
        "id": "e36",
        "kind": "roll",
        "seq": 36,
        "source": "engine",
        "total": 18,
        "undo": true,
        "vs": "AC 16",
        "why": [
          {
            "slug": "base",
            "source": "base",
            "value": 7,
          },
          {
            "slug": "multiple-attack-penalty",
            "source": "multiple-attack-penalty (map World)",
            "value": -4,
          },
        ],
      }
    `);
  });

  test("a miss", () => {
    const a = spawn(initialWorldState("c", "t"), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const seeded = seed(b.state, [{ sides: 20, face: 2 }]);
    const miss = run(seeded, { kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "dogslicer" } }, "m1");
    const items = projectFeed(asWire(miss.events), miss.state as never);
    const roll = items.find((item) => item.kind === "roll");
    expect(roll).toMatchInlineSnapshot(`
      {
        "authority": "engine",
        "degree": "failure",
        "faces": [
          2,
        ],
        "formula": "1d20+7",
        "id": "e6",
        "kind": "roll",
        "seq": 6,
        "source": "engine",
        "total": 9,
        "undo": true,
        "vs": "AC 16",
        "why": [
          {
            "slug": "base",
            "source": "base",
            "value": 7,
          },
        ],
      }
    `);
    if (roll?.kind === "roll") {
      expect(roll.degree).toBe("failure");
      expect(roll.damage).toBeUndefined();
    }
  });

  test("damage-to-zero death line", () => {
    const made = run(
      initialWorldState("c", "t"),
      { kind: "createMap", parentMapId: "world", name: "Pit", mapKind: "battlemap", grid: { cols: 80, rows: 8, squareFt: 5, blocked: [] } },
      "pit",
    );
    const a = spawn(made.state, "a", "map_pit", { x: 0, y: 0, side: "a", name: "A" });
    const b = spawn(a.state, "b", "map_pit", { x: 1, y: 0, side: "b", name: "B" });
    const started = run(
      seed(b.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
        { sides: 20, face: 12 },
        { sides: 6, face: 6 },
      ]),
      { kind: "startEncounter", mapId: "map_pit", participants: [a.id, b.id] },
      "enc",
    );
    const killing = run(started.state, { kind: "startActivity", activity: "strike", actor: a.id, targets: [b.id], params: { weapon: "dogslicer" } }, "kill");
    const items = projectFeed(asWire(killing.events), killing.state as never);
    const roll = items.find((item) => item.kind === "roll");
    const died = items.find((item) => item.kind === "system" && item.kind === "system" && item.text.includes("dies"));
    expect(roll?.kind === "roll" && roll.dies).toBe(true);
    expect(died?.kind === "system" ? died.text : "").toContain("dies");
    expect({ roll, died }).toMatchInlineSnapshot(`
      {
        "died": {
          "authority": "engine",
          "id": "e45-died",
          "kind": "system",
          "seq": 45,
          "source": "engine",
          "text": "B dies",
        },
        "roll": {
          "authority": "engine",
          "damage": {
            "amount": 6,
            "type": "slashing",
          },
          "degree": "success",
          "dies": true,
          "faces": [
            12,
          ],
          "formula": "1d20+7",
          "hp": {
            "after": 0,
            "before": 6,
          },
          "id": "e23",
          "kind": "roll",
          "seq": 23,
          "source": "engine",
          "total": 19,
          "undo": true,
          "vs": "AC 16",
          "why": [
            {
              "slug": "base",
              "source": "base",
              "value": 7,
            },
          ],
        },
      }
    `);
  });

  test("reaction decision card pending (Scuttle)", () => {
    const made = run(
      initialWorldState("c", "t"),
      { kind: "createMap", parentMapId: "world", name: "Pit", mapKind: "battlemap", grid: { cols: 80, rows: 8, squareFt: 5, blocked: [] } },
      "pit",
    );
    const a = spawn(made.state, "a", "map_pit", { x: 0, y: 0, side: "a", name: "A" });
    const b = spawn(a.state, "b", "map_pit", { x: 5, y: 0, side: "b", name: "B" });
    const c = spawn(b.state, "c", "map_pit", { x: 0, y: 2, side: "a", name: "C" });
    const started = run(
      seed(c.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
        { sides: 20, face: 10 },
      ]),
      { kind: "startEncounter", mapId: "map_pit", participants: [a.id, b.id, c.id] },
      "enc",
    );
    const stride = run(started.state, { kind: "startActivity", activity: "stride", actor: a.id, targets: [], params: { x: 0, y: 1 } }, "stride");
    const items = projectFeed(asWire(stride.events), stride.state as never);
    const decision = items.find((item) => item.kind === "decision");
    expect(decision).toMatchInlineSnapshot(`
      {
        "authority": "engine",
        "decisionId": "stride:d4",
        "id": "decision-stride:d4",
        "kind": "decision",
        "options": [
          {
            "id": "use",
            "label": "Goblin Scuttle",
          },
          {
            "id": "decline",
            "label": "Decline",
          },
        ],
        "prompt": "Goblin Scuttle",
        "rootSeq": 23,
        "seq": 23,
        "source": "engine",
      }
    `);
    if (decision?.kind === "decision") {
      expect(decision.prompt).toBe("Goblin Scuttle");
      expect(decision.options.map((opt) => opt.id).sort()).toEqual(["decline", "use"].sort());
    }
  });

  test("rejected command line", () => {
    const items = projectFeed([], null, [{ id: "r1", text: "reject notYourTurn ent_b is not the current turn" }]);
    expect(items).toMatchInlineSnapshot(`
      [
        {
          "authority": "engine",
          "id": "r1",
          "kind": "reject",
          "seq": 9007199254740991,
          "source": "engine",
          "text": "reject notYourTurn ent_b is not the current turn",
        },
      ]
    `);
  });

  test("initiative roll sequence + turn markers", () => {
    const a = spawn(initialWorldState("c", "t"), "a", "world", { name: "A" });
    const b = spawn(a.state, "b", "world", { name: "B" });
    const started = run(
      seed(b.state, [
        { sides: 20, face: 15 },
        { sides: 20, face: 5 },
      ]),
      { kind: "startEncounter", mapId: "world", participants: [a.id, b.id] },
      "enc",
    );
    const items = projectFeed(asWire(started.events), started.state as never).filter(
      (item) => item.kind === "system" && (item.text.startsWith("Initiative") || item.text.startsWith("Encounter") || item.text.startsWith("Turn")),
    );
    expect(items.map((item) => (item.kind === "system" ? item.text : ""))).toMatchInlineSnapshot(`
      [
        "Initiative A: 1d20+2 [15] = 17",
        "Initiative B: 1d20+2 [5] = 7",
        "Encounter started · round 1",
        "Turn started: A",
      ]
    `);
  });
});
