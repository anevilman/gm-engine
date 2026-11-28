import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { installTestFixtures, restoreTestFixtures } from "../../core/src/__fixtures__/with-test-activities.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, type Command, type CommandEnvelope, type WorldState } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function hasCycle(state: WorldState): boolean {
  for (const map of Object.values(state.maps)) {
    const seen = new Set<string>();
    let current: string | null = map.id;
    while (current !== null) {
      if (seen.has(current)) {
        return true;
      }
      seen.add(current);
      current = state.maps[current]?.parentMapId ?? null;
    }
  }
  return false;
}

function step(state: WorldState, roll: number, n: number): unknown {
  const maps = Object.values(state.maps);
  const entities = Object.values(state.entities);
  const creatures = entities.filter((entity) => entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature");
  const map = maps[roll % maps.length];
  const kind = roll % 22;
  if (!map) {
    return { kind: "say", speaker: "gm", text: `n${n}` };
  }
  if (kind === 0) {
    return { kind: "createMap", parentMapId: map.id, name: `Place ${n}`, mapKind: n % 2 === 0 ? "site" : "room" };
  }
  if (kind === 1) {
    return {
      kind: "createMap",
      parentMapId: map.id,
      name: `Grid ${n}`,
      mapKind: "battlemap",
      grid: { cols: 2 + (roll % 3), rows: 2, squareFt: 5, blocked: [] },
    };
  }
  if (kind === 2) {
    return {
      kind: "spawnEntity",
      from: { freeform: { name: `E${n}`, kind: n % 2 === 0 ? "pc" : "creature" } },
      at: { kind: "map", mapId: map.id },
    };
  }
  if (kind === 3 && entities.length > 0) {
    const entity = entities[roll % entities.length];
    const dest = maps[(roll + 3) % maps.length];
    if (!entity || !dest) {
      return { kind: "narrate", text: "nowhere" };
    }
    if (dest.grid && roll % 2 === 0) {
      return { kind: "moveEntity", id: entity.id, to: { kind: "map", mapId: dest.id, at: { x: 0, y: 0 } } };
    }
    return { kind: "moveEntity", id: entity.id, to: { kind: "map", mapId: dest.id } };
  }
  if (kind === 4 && entities.length > 1) {
    const entity = entities[roll % entities.length];
    const carrier = entities[(roll + 1) % entities.length];
    if (!entity || !carrier) {
      return { kind: "say", speaker: "gm", text: "no" };
    }
    return { kind: "moveEntity", id: entity.id, to: { kind: "carried", by: carrier.id } };
  }
  if (kind === 5 && maps.length > 1) {
    const child = maps[1 + (roll % (maps.length - 1))];
    const parent = maps[roll % maps.length];
    if (!child || !parent) {
      return { kind: "say", speaker: "gm", text: "map" };
    }
    return { kind: "moveMap", mapId: child.id, newParent: parent.id };
  }
  if (kind === 6 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: `note ${n}` };
    }
    const hp = roll % 11 === 0 ? -1 : roll % 5;
    return {
      kind: "override",
      inner: { kind: "setField", id: entity.id, path: "fields.hp.current", value: hp },
    };
  }
  if (kind === 7) {
    return { kind: "roll", formula: roll % 2 === 0 ? "2d6+3" : "1d20" };
  }
  if (kind === 8 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "roll", formula: "1d4" };
    }
    return { kind: "rollCheck", entity: entity.id, stat: "perception", dc: 15 };
  }
  if (kind === 9 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "fx" };
    }
    const slugs = ["frightened", "prone", "off-guard", "dying"] as const;
    const slug = slugs[roll % slugs.length] ?? "prone";
    return { kind: "addEffect", target: entity.id, effect: { slug, value: 1 + (roll % 3) } };
  }
  if (kind === 10 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    const effect =
      entity && (entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature")
        ? entity.fields.effects[roll % Math.max(entity.fields.effects.length, 1)]
        : undefined;
    if (!entity || !effect) {
      return { kind: "say", speaker: "gm", text: "no-fx" };
    }
    return { kind: "removeEffect", target: entity.id, effectId: effect.id };
  }
  if (kind === 11 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "k" };
    }
    return { kind: "killEntity", id: entity.id };
  }
  if (kind === 12 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "pin" };
    }
    const paths = ["fields.hp", "fields.effects", "location", "notes.public"] as const;
    const path = paths[roll % paths.length] ?? "fields.hp";
    return { kind: roll % 2 === 0 ? "pin" : "unpin", id: entity.id, path };
  }
  if (kind === 14 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "dmg" };
    }
    return { kind: "damage", target: entity.id, amount: 1 + (roll % 4), type: roll % 2 === 0 ? "slashing" : "poison" };
  }
  if (kind === 15 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "st" };
    }
    return { kind: "startActivity", activity: roll % 2 === 0 ? "start-turn" : "end-turn", actor: entity.id, targets: [] };
  }
  if (kind === 16 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "rs" };
    }
    return { kind: "startActivity", activity: "raise-a-shield", actor: entity.id, targets: [] };
  }
  if (kind === 17 && creatures.length > 1) {
    const caster = creatures[roll % creatures.length];
    const target = creatures[(roll + 1) % creatures.length];
    if (!caster || !target) {
      return { kind: "say", speaker: "gm", text: "cast" };
    }
    if (roll % 5 === 0) {
      return { kind: "startActivity", activity: "strike", actor: caster.id, targets: [target.id] };
    }
    return {
      kind: "startActivity",
      activity: roll % 3 === 0 ? "test-ruling" : "test-venom-bolt",
      actor: caster.id,
      targets: roll % 3 === 0 ? [] : [target.id],
    };
  }
  if (kind === 18 && (state.pending || Object.values(state.entities).some((entity) => entity.kind === "activity"))) {
    return { kind: "cancelAction" };
  }
  if (kind === 20) {
    return {
      kind: "addEffect",
      target: map.id,
      effect: {
        slug: "blessed-ground",
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [
          {
            kind: "modifier",
            reach: "map",
            mod: { slug: "blessed-ground", type: "status", selector: "all-checks", value: 1 },
          },
        ],
      },
    };
  }
  if (kind === 21) {
    const items = entities.filter((entity) => entity.kind === "item");
    const item = items[roll % Math.max(items.length, 1)];
    if (!item) {
      return {
        kind: "spawnEntity",
        from: { freeform: { name: `Item${n}`, kind: "item" } },
        at: { kind: "map", mapId: map.id },
      };
    }
    return {
      kind: "addEffect",
      target: item.id,
      effect: {
        slug: "ring-ward",
        kind: "item",
        duration: { kind: "unlimited" },
        hooks: [
          {
            kind: "modifier",
            reach: "carrier",
            mod: { slug: "ring-ward", type: "item", selector: "ac", value: 1 },
          },
        ],
      },
    };
  }
  if (kind === 19 && state.pending?.paused) {
    const option = state.pending.paused.decision.options?.[0]?.id ?? "decline";
    const activity = state.entities[state.pending.paused.activityId];
    const rootSeq = activity && activity.kind === "activity" ? activity.fields.rootSeq : 0;
    return {
      kind: "resolveDecision",
      rootSeq,
      decisionId: state.pending.paused.decision.id,
      answer: { optionId: option },
    };
  }
  if (kind === 13 && creatures.length > 0) {
    const entity = creatures[roll % creatures.length];
    if (!entity) {
      return { kind: "say", speaker: "gm", text: "ov" };
    }
    return {
      kind: "override",
      inner: { kind: "addEffect", target: entity.id, effect: { slug: "unconscious" } },
    };
  }
  return { kind: "say", speaker: "gm", text: roll % 4 === 0 ? `marked 12 hp at ${n}` : `line ${n}` };
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("rebuild property", () => {
  test("random command sequences keep rebuild equal to the live projection and the map tree acyclic", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 24 }), (rolls) => {
        const dir = mkdtempSync(join(tmpdir(), "gm-prop-"));
        const store = CampaignStore.create(dir, "camp", "Prop", { snapshotEvery: 3 });
        try {
          rolls.forEach((roll, index) => {
            const command = step(store.getState(), roll, index + 1);
            const result = store.apply(env(command, `c${index}`));
            expect(result.ok === true || result.ok === false).toBe(true);
            expect(hasCycle(store.getState())).toBe(false);
            expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
            expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
          });
        } finally {
          store.close();
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { numRuns: 12 },
    );
  });
});
