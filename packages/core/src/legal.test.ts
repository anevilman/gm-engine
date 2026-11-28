import { describe, expect, test } from "bun:test";
import "./registry.generated.ts";
import { withTestActivities } from "./__fixtures__/with-test-activities.ts";
import { execute } from "./execute.ts";
import { legalCommands } from "./legal.ts";
import { defineActivity } from "./rules/activity-def.ts";
import { seedRng } from "./rules/rng.ts";
import { findSeed } from "./rules/scripted-seed.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, WorldState } from "./types.ts";
import { hasAttribute } from "./location.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

type Ok = Extract<CommandResult, { ok: true }>;

function must(result: CommandResult): Ok {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function run(state: WorldState, command: Command, cmdId: string): Ok {
  return must(execute(state, env(command, cmdId)));
}

function fresh(): WorldState {
  return initialWorldState("camp", "M4.2");
}

function grid(state: WorldState, cmdId = "pit"): { state: WorldState; mapId: string } {
  const next = run(
    state,
    {
      kind: "createMap",
      parentMapId: "world",
      name: "Pit",
      mapKind: "battlemap",
      grid: { cols: 80, rows: 8, squareFt: 5, blocked: [] },
    },
    cmdId,
  );
  return { state: next.state, mapId: `map_${cmdId}` };
}

function spawn(
  state: WorldState,
  cmdId: string,
  mapId: string,
  opts: { x?: number; y?: number; name?: string; side?: string } = {},
): { state: WorldState; id: string } {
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
  return { state: next.state, id: `ent_${cmdId}` };
}

function seed(state: WorldState, sequence: { sides: number; face: number }[]): WorldState {
  return { ...state, rng: seedRng(findSeed(sequence)) };
}

function twoGoblins(): { state: WorldState; a: string; b: string; mapId: string } {
  const made = grid(fresh());
  const a = spawn(made.state, "a", made.mapId, { x: 0, y: 0, side: "a", name: "A" });
  const b = spawn(a.state, "b", made.mapId, { x: 1, y: 0, side: "b", name: "B" });
  const started = run(
    seed(b.state, [
      { sides: 20, face: 15 },
      { sides: 20, face: 5 },
    ]),
    { kind: "startEncounter", mapId: made.mapId, participants: [a.id, b.id] },
    "enc",
  );
  return { state: started.state, a: a.id, b: b.id, mapId: made.mapId };
}

function kinds(state: WorldState, actor: string): string[] {
  return legalCommands(state, actor).map((cmd) => cmd.activity);
}

function strikeWeapons(state: WorldState, actor: string): string[] {
  return legalCommands(state, actor)
    .filter((cmd) => cmd.activity === "strike")
    .flatMap((cmd) => (cmd.params ?? []).map((row) => String(row["weapon"] ?? "")));
}

function strikeTargets(state: WorldState, actor: string): string[] {
  return legalCommands(state, actor)
    .filter((cmd) => cmd.activity === "strike")
    .flatMap((cmd) => cmd.targetSets.flat());
}

describe("legalCommands", () => {
  test("legal-offers-strike-with-targets", () => {
    const { state, a, b } = twoGoblins();
    expect(state.encounter?.order[0]).toBe(a);
    const offered = legalCommands(state, a);
    expect(kinds(state, a)).toEqual(expect.arrayContaining(["strike", "stride", "step", "end-turn", "power-attack"]));
    expect(strikeTargets(state, a)).toContain(b);
    expect(strikeWeapons(state, a)).toEqual(expect.arrayContaining(["dogslicer", "shortbow"]));
    expect(
      offered
        .filter((cmd) => cmd.activity === "stride" || cmd.activity === "step" || cmd.activity === "crawl")
        .every((cmd) => cmd.needs === "square"),
    ).toBe(true);
    expect(kinds(state, a)).not.toContain("crawl");
  });

  test("legal-excludes-dead-targets", () => {
    const { state, a, b } = twoGoblins();
    const killed = run(state, { kind: "killEntity", id: b }, "kill");
    expect(hasAttribute(killed.state.entities[b] as Entity, "dead")).toBe(true);
    expect(strikeTargets(killed.state, a)).not.toContain(b);
  });

  test("legal-no-arrows-no-shortbow", () => {
    const { state, a } = twoGoblins();
    const emptied = run(
      state,
      { kind: "override", inner: { kind: "setField", id: a, path: "fields.ammo", value: { arrows: 0 } } },
      "ammo",
    );
    const weapons = strikeWeapons(emptied.state, a);
    expect(weapons).toContain("dogslicer");
    expect(weapons).not.toContain("shortbow");
  });

  test("legal-off-turn-empty-and-no-reaction-quick-actions", () => {
    const { state, a, b } = twoGoblins();
    expect(state.encounter?.order[0]).toBe(a);
    const offered = legalCommands(state, b);
    expect(offered).toEqual([]);
    expect(legalCommands(state, a).some((cmd) => cmd.cost && "reaction" in cmd.cost)).toBe(false);
    expect(offered.some((cmd) => cmd.activity === "strike")).toBe(false);
    expect(offered.some((cmd) => cmd.activity === "end-turn")).toBe(false);
  });

  test("legal-no-actions-left-only-end-turn", () => {
    const { state, a } = twoGoblins();
    const spent = run(
      state,
      { kind: "override", inner: { kind: "setField", id: a, path: "fields.actions", value: { left: 0, reaction: true } } },
      "spent",
    );
    const offered = legalCommands(spent.state, a);
    const actionCost = offered.filter((cmd) => cmd.cost && "actions" in cmd.cost);
    expect(actionCost).toEqual([]);
    expect(offered.some((cmd) => cmd.activity === "end-turn")).toBe(true);
    expect(offered.map((cmd) => cmd.activity)).toEqual(["end-turn"]);
  });

  test("legal-raise-shield-needs-shield", () => {
    const { state, a } = twoGoblins();
    expect(kinds(state, a)).not.toContain("raise-a-shield");
    const withShield = run(
      state,
      {
        kind: "override",
        inner: {
          kind: "setField",
          id: a,
          path: "fields.shield",
          value: { hardness: 5, hp: { current: 20, max: 20 } },
        },
      },
      "shield",
    );
    expect(kinds(withShield.state, a)).toContain("raise-a-shield");
  });

  test("legal-is-subset-of-execute", () => {
    const { state, a } = twoGoblins();
    const offered = legalCommands(state, a);
    expect(offered.length).toBeGreaterThan(0);
    let n = 0;
    for (const cmd of offered) {
      if (cmd.needs === "square") {
        continue;
      }
      const paramList = cmd.params && cmd.params.length > 0 ? cmd.params : [undefined];
      const sets = cmd.targetSets.length > 0 ? cmd.targetSets : [[]];
      for (const params of paramList) {
        for (const targets of sets) {
          n += 1;
          const result = execute(
            structuredClone(state),
            env(
              {
                kind: "startActivity",
                activity: cmd.activity,
                actor: cmd.actor,
                targets,
                ...(params ? { params } : {}),
              },
              `sub${n}`,
            ),
          );
          expect(result.ok).toBe(true);
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  test("legal-stand-only-when-prone-and-nonlethal-strike-variants", () => {
    const { state, a } = twoGoblins();
    const weapons = legalCommands(state, a).filter((cmd) => cmd.activity === "strike");
    expect(weapons.some((cmd) => cmd.params?.[0]?.["weapon"] === "dogslicer" && cmd.params?.[0]?.["nonlethal"] === true)).toBe(true);
    expect(weapons.some((cmd) => cmd.params?.[0]?.["weapon"] === "shortbow" && cmd.params?.[0]?.["nonlethal"] === true)).toBe(false);
    expect(kinds(state, a)).toContain("drop-prone");
    expect(kinds(state, a)).not.toContain("stand");
    expect(kinds(state, a)).toContain("stride");
    const prone = run(
      state,
      { kind: "override", inner: { kind: "setField", id: a, path: "fields.attributes", value: { prone: true } } },
      "prone",
    );
    expect(kinds(prone.state, a)).toContain("stand");
    expect(kinds(prone.state, a)).toContain("crawl");
    expect(kinds(prone.state, a)).not.toContain("drop-prone");
    expect(kinds(prone.state, a)).not.toContain("stride");
    expect(kinds(prone.state, a)).not.toContain("step");
    const crawl = legalCommands(prone.state, a).find((cmd) => cmd.activity === "crawl");
    expect(crawl?.needs).toBe("square");
  });

  test("legal-prone-is-subset-of-execute", () => {
    const { state, a } = twoGoblins();
    const prone = run(
      state,
      { kind: "override", inner: { kind: "setField", id: a, path: "fields.attributes", value: { prone: true } } },
      "prone",
    );
    const offered = legalCommands(prone.state, a);
    expect(offered.some((cmd) => cmd.activity === "crawl")).toBe(true);
    expect(offered.some((cmd) => cmd.activity === "stand")).toBe(true);
    expect(offered.some((cmd) => cmd.activity === "stride" || cmd.activity === "step")).toBe(false);
    let n = 0;
    for (const cmd of offered) {
      const paramList =
        cmd.needs === "square" ? [{ x: 0, y: 1 }] : cmd.params && cmd.params.length > 0 ? cmd.params : [undefined];
      const sets = cmd.targetSets.length > 0 ? cmd.targetSets : [[]];
      for (const params of paramList) {
        for (const targets of sets) {
          n += 1;
          const result = execute(
            structuredClone(prone.state),
            env(
              {
                kind: "startActivity",
                activity: cmd.activity,
                actor: cmd.actor,
                targets,
                ...(params ? { params } : {}),
              },
              `prone${n}`,
            ),
          );
          expect(result.ok).toBe(true);
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  test("legal-is-data-driven", () => {
    const { state, a } = twoGoblins();
    withTestActivities(
      [
        defineActivity({
          kind: "test-wave",
          cost: { actions: 1 },
          run: () => ({ done: true }),
        }),
      ],
      () => {
        expect(kinds(state, a)).toContain("test-wave");
      },
    );
    expect(kinds(state, a)).not.toContain("test-wave");
  });
});
