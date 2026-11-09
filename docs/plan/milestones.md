# Milestones

Every milestone ends green on `bun run typecheck && bun run lint && bun test`; CI also builds the Windows exe. Unit tests make no network calls.

**Current milestone: M5.**

## Done (details in git history)
- M0: scaffold, licensing gates, hello-world exe — `adc7446` (CI: `a1035f6`)
- M1: world store, commands, policy, undo/rewind, pins, debug page — `fc26ccc`
- M2: rules core I (authority, RNG/dice, modifiers, `effective()`, checks/degrees, effects) — `330732a`
- M3: rules core II (step queue, hooks, decision pauses, Shield Block) — `33947ca`
- M3.1: per-file registries, hooks on any bearer with reach — `f5f1885`
- M3.2: activities (step-indexed `run`, shared queue, named outputs) — `ed79662`
- M3.3: slash from the registry (no aliases), conditions as attributes, consequences as World hooks, turns as activities, no test content shipped — `de67bb7`
- M4: ORC import, goblin warrior only (versioned templates, generated Goblin Scuttle, strike traits, MAP, Stride/Step, initiative) — `6c193aa`

## Phase 1: player-driven slice (no AI)
| # | Milestone | Done when | Tests |
|---|---|---|---|
| M4 | **ORC content import, goblin only**: importer (generic in shape, targets only Monster Core goblin warrior) with the ORC gate, lore strip and denylist, loaded into versioned `templates`; everything the goblin uses works: Dogslicer and Shortbow strikes with their traits, Goblin Scuttle as a reaction, plus the statuses it needs as attributes + hooks (content.md); Foundry rule elements mapped to our modifier/hook kinds where possible, the rest flagged in the import report; generates first-class `*.activity.ts` / `*.step.ts` files into `content/generated/` (no overrides, any duplicate kind fails the build; wrong output is fixed in the importer and regenerated); `spawnEntity {templateId}` records the template version. Kobold warrior, skeleton guard and the hand-authored L1 fighter are deferred | Generated JSON committed with Foundry commit hash; import report lists skipped OGL docs and unmapped rule elements; re-import adds versions without touching instances; two goblin warriors spawned from the template fight to a death | OGL doc skipped; denylist hit fails build; goblin warrior snapshot; each goblin trait (agile, backstabber, finesse, deadly-d10, range increment, reload-0) and Goblin Scuttle in scripted-dice tests; rule-element mapping tests (FlatModifier, a resistance) |
| M5 | **One combat**, mostly content on top of M2–M3.3: `startEncounter`, initiative, turns (turn-start/end timing), 3 actions + reaction, MAP, Strike/Stride/Step/Stand/Drop Prone/End Turn as activities, damage + IWR, nonlethal, dying/wounded/recovery, off-guard/prone/frightened; `killEntity` as an action; `legalCommands` | CLI or debug page fight: fighter vs 2 goblins to a winner; a player can `killEntity` a goblin mid-fight and the engine removes it from initiative and ends combat; an override that sets goblin HP 0 just sets HP 0 | Scripted-dice scenario tests; skeleton resistance; `legalCommands` ⊆ accepted by `execute`; event-driven death (damage to 0 → dead, nonlethal → unconscious, PC → dying 1 / 2 on crit); frightened decrements at end of turn and tolerates an override removing it |
| M6 | **Server + F&F UI**: `Bun.serve` + ws, UI embedded in the exe, chat feed projection with inline roll cards (with the "why" breakdown), decision/reaction prompt cards, input with slash commands, quick actions from `legalCommands`, sidebar (grid map, breadcrumb, character cards, edit drawer as override), undo / rewind-to-here, log view with source badges | Two browser tabs on the compiled `gm-engine.exe` play the M5 fight with the same state; every UI action is visible as a command in the log | Protocol zod tests; resync-by-seq; projection snapshot tests; one Playwright smoke test of the fight |

Phase 1 exit check: one player can explore three nested maps, start the fight, play it out or end it by fiat, answer a reaction prompt, undo, rewind, branch (copy the file), and reload. All of that through commands, with nothing UI-only.

## Phase 2: AI layers (same commands)
| # | Milestone | Done when | Tests |
|---|---|---|---|
| M7 | **Jev:** player text → `legalCommands` choice; gate nouls; monster tactics; reaction prompts and other option-list decisions; thresholds, shuffle-recheck; fallback stub | Free-text "I hit the nearer goblin" works on PC turns; monsters act and react via Jev | Fake DecisionPort routing tests; `evals/intent.jsonl` ≥ 50 incl. adversarial ("I hit for 50"); latency recorded |
| M8 | **Director toolset:** tool defs generated from command schemas; tool loop with `source: ai`; narrative writes free; `useEngineAction` during encounter; answers `needsDecision` pauses with step atoms within `bounds`; plot summary | Director builds a scene, introduces an NPC, starts the encounter, rules on a decision pause; rejected mechanical calls are visible in the log | "AI can't setField HP in encounter"; "AI direct write to pinned path rejected, AI override writes it"; "AI decision answers go through hooks and pins"; recorded-fixture tests |
| M9 | **NPC voices + memory v1:** per-NPC episode memories from `event_perceivers`; latest-N + tags + FTS5; director plot; derived-memory deletion on rewind/undo; journal view; `editMemory`/`pinMemory` | Talk to an NPC, leave, come back two scenes later: it remembers only what it saw | Context-builder isolation test (NPC B's memory never in NPC A's prompt); rewind deletes derived memories test; `evals/memory` recall cases |
| M10 (opt) | Vector retrieval / MemPalace trial behind `MemoryPort`, only if M9 evals show misses | Eval recall improves measurably | A/B on `evals/memory` |
