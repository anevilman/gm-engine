import { describe, expect, test } from "bun:test";
import { execute } from "../execute.ts";
import { initialWorldState } from "../state.ts";
import type { CommandEnvelope } from "../types.ts";
import { commandJsonSchemas, parseCommand, parseEnvelope } from "./schemas.ts";

describe("command schemas", () => {
  test("accepts the M1 commands and rejects malformed ones", () => {
    expect(parseCommand({ kind: "say", speaker: "gm", text: "hello" }).ok).toBe(true);
    expect(parseCommand({ kind: "narrate", text: "A door." }).ok).toBe(true);
    expect(
      parseCommand({ kind: "createMap", parentMapId: "world", name: "Town", mapKind: "settlement" }).ok,
    ).toBe(true);
    expect(
      parseCommand({
        kind: "editMap",
        mapId: "map_town",
        patch: [{ op: "set", path: ["name"], value: "City" }],
      }).ok,
    ).toBe(true);
    expect(parseCommand({ kind: "moveMap", mapId: "map_town", newParent: "world" }).ok).toBe(true);
    expect(
      parseCommand({
        kind: "spawnEntity",
        from: { freeform: { name: "Ada", kind: "pc" } },
        at: { kind: "map", mapId: "world" },
      }).ok,
    ).toBe(true);
    expect(
      parseCommand({
        kind: "spawnEntity",
        from: { templateId: "goblin" },
        at: { kind: "map", mapId: "world" },
      }).ok,
    ).toBe(true);
    expect(parseCommand({ kind: "removeEntity", id: "ent_a" }).ok).toBe(true);
    expect(
      parseCommand({ kind: "moveEntity", id: "ent_a", to: { kind: "carried", by: "ent_b" } }).ok,
    ).toBe(true);
    expect(parseCommand({ kind: "editNotes", id: "ent_a", which: "public", text: "limps" }).ok).toBe(true);
    expect(parseCommand({ kind: "setField", id: "ent_a", path: "fields.hp.current", value: 0 }).ok).toBe(true);
    expect(parseCommand({ kind: "killEntity", id: "ent_a" }).ok).toBe(true);
    expect(parseCommand({ kind: "pin", id: "ent_a", path: "fields.hp" }).ok).toBe(true);
    expect(parseCommand({ kind: "unpin", id: "ent_a", path: "fields.hp" }).ok).toBe(true);
    expect(parseCommand({ kind: "undo" }).ok).toBe(true);
    expect(parseCommand({ kind: "rewind", toSeq: 3 }).ok).toBe(true);
    expect(
      parseCommand({
        kind: "override",
        pin: true,
        inner: { kind: "setField", id: "ent_a", path: "fields.hp.current", value: 1 },
      }).ok,
    ).toBe(true);

    expect(parseCommand({ kind: "say", speaker: "gm", text: "" }).ok).toBe(false);
    expect(parseCommand({ kind: "createMap", name: "Town" }).ok).toBe(false);
    expect(parseCommand({ kind: "rewind", toSeq: -1 }).ok).toBe(false);
    expect(parseCommand({ kind: "roll", formula: "1d20" }).ok).toBe(true);
    expect(parseCommand({ kind: "roll", formula: "2d6+3" }).ok).toBe(true);
    expect(parseCommand({ kind: "roll", formula: "nope" }).ok).toBe(false);
    expect(parseCommand({ kind: "rollCheck", entity: "ent_a", stat: "perception", dc: 15 }).ok).toBe(true);
    expect(parseCommand({ kind: "addEffect", target: "ent_a", effect: { slug: "frightened", value: 2 } }).ok).toBe(true);
    expect(parseCommand({ kind: "removeEffect", target: "ent_a", effectId: "eff_1" }).ok).toBe(true);
    expect(parseCommand({ kind: "castSpell", actor: "ent_a", spell: "test-venom-bolt", target: "ent_b" }).ok).toBe(false);
    expect(parseCommand({ kind: "raiseShield", actor: "ent_a" }).ok).toBe(false);
    expect(parseCommand({ kind: "startTurn", actor: "ent_a" }).ok).toBe(false);
    expect(parseCommand({ kind: "endTurn", actor: "ent_a" }).ok).toBe(false);
    expect(parseCommand({ kind: "damage", target: "ent_a", amount: 8, type: "slashing" }).ok).toBe(true);
    expect(parseCommand({ kind: "damage", target: "ent_a", formula: "2d6", type: "poison", nonlethal: true }).ok).toBe(true);
    expect(parseCommand({ kind: "heal", target: "ent_a", amount: 4 }).ok).toBe(true);
    expect(parseCommand({ kind: "heal", target: "ent_a", formula: "1d8" }).ok).toBe(true);
    expect(parseCommand({ kind: "startActivity", activity: "start-turn", actor: "ent_a", targets: [] }).ok).toBe(true);
    expect(parseCommand({ kind: "startActivity", activity: "end-turn", actor: "ent_a", targets: [] }).ok).toBe(true);
    expect(
      parseCommand({
        kind: "resolveDecision",
        rootSeq: 1,
        decisionId: "d1",
        answer: { optionId: "use" },
      }).ok,
    ).toBe(true);
    expect(
      parseCommand({
        kind: "resolveDecision",
        rootSeq: 1,
        decisionId: "d1",
        answer: { steps: [{ kind: "heal", params: { target: "ent_a", amount: 1 } }] },
      }).ok,
    ).toBe(true);
    expect(parseCommand({ kind: "cancelAction", rootSeq: 3 }).ok).toBe(true);
    expect(parseCommand({ kind: "cancelAction" }).ok).toBe(true);
    expect(parseCommand({ kind: "startActivity", activity: "strike", actor: "ent_a", targets: ["ent_b"] }).ok).toBe(true);
    expect(parseCommand({ kind: "castSpell" }).ok).toBe(false);
    expect(parseCommand({ kind: "damage", target: "ent_a", type: "fire" }).ok).toBe(true);
    expect(parseCommand({ kind: "roll", formula: "101d6" }).ok).toBe(false);
    expect(parseCommand({ kind: "setField", id: "ent_a", path: "hp", value: 1, extra: true }).ok).toBe(false);
    const missingValue = parseCommand({ kind: "editMap", mapId: "m", patch: [{ op: "set", path: ["name"] }] });
    expect(missingValue.ok).toBe(false);
  });

  test("envelope requires a matching source and actor", () => {
    const good = parseEnvelope({
      cmdId: "cmd_1",
      source: "player",
      actor: { kind: "player", playerId: "local" },
      command: { kind: "undo" },
    });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.envelope.visibility).toBe("all");
    }

    expect(
      parseEnvelope({
        cmdId: "bad id",
        source: "player",
        actor: { kind: "player", playerId: "local" },
        command: { kind: "undo" },
      }).ok,
    ).toBe(false);
    const mismatch = parseEnvelope({
      cmdId: "cmd_2",
      source: "player",
      actor: { kind: "engine" },
      command: { kind: "undo" },
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.detail).toContain("does not match");
    }
    expect(
      parseEnvelope({
        cmdId: "cmd_3",
        source: "ai",
        actor: { kind: "ai", agent: "npc:ent_a" },
        command: { kind: "say", speaker: "gm", text: "hi" },
      }).ok,
    ).toBe(true);
    expect(
      parseEnvelope({
        cmdId: "cmd_4",
        source: "ai",
        actor: { kind: "ai", agent: "narrator" },
        command: { kind: "say", speaker: "gm", text: "hi" },
      }).ok,
    ).toBe(false);
  });

  test("exports JSON Schema for each command", () => {
    const schemas = commandJsonSchemas();
    for (const name of ["say", "createMap", "spawnEntity", "setField", "override", "rewind", "undo", "roll", "rollCheck", "addEffect", "removeEffect"]) {
      const schema = schemas[name] as { type?: string } | undefined;
      expect(schema?.type === "object" || schema !== undefined).toBe(true);
    }
    const say = schemas["say"] as { properties?: { kind?: { const?: string } } };
    expect(say.properties?.kind?.const).toBe("say");
  });

  test("template spawn materializes the latest shipped goblin and records its version", () => {
    const envelope: CommandEnvelope = {
      cmdId: "tpl",
      source: "player",
      actor: { kind: "player", playerId: "local" },
      visibility: "all",
      command: {
        kind: "spawnEntity",
        from: { templateId: "goblin-warrior" },
        at: { kind: "map", mapId: "world" },
        side: "a",
      },
    };
    const result = execute(initialWorldState("camp", "Test"), envelope);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const goblin = result.state.entities["ent_tpl"];
      expect(goblin?.templateId).toBe("goblin-warrior");
      expect(goblin?.templateVersion).toBe(1);
      expect(goblin?.kind).toBe("creature");
      if (goblin && goblin.kind === "creature") {
        expect(goblin.fields.hp).toEqual({ current: 6, temp: 0, max: 6 });
        expect(goblin.fields.ac).toBe(16);
        expect(goblin.fields.side).toBe("a");
        expect(goblin.fields.ammo).toEqual({ arrows: 10 });
      }
    }
    const missing = execute(initialWorldState("camp", "Test"), {
      ...envelope,
      cmdId: "miss",
      command: { kind: "spawnEntity", from: { templateId: "unknownRef" }, at: { kind: "map", mapId: "world" } },
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe("unknownRef");
      expect(missing.detail).toContain("unknownRef");
    }
  });
});
