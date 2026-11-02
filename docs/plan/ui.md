# UI

## Debug page (now)
An ugly HTML page embedded in the exe at `/` and `/debug` (`packages/web/index.html`). Every control posts a command (`POST /api/campaigns/:id/commands`) or canonical slash text; there is no UI-only logic. It creates and opens campaigns, edits the map tree, spawns and moves entities, edits fields and notes as player overrides, posts chat, adds effects to entities and maps (hook JSON plus ring / blessed-ground / aura presets), starts activities, answers decisions, and shows the live event log with undo and rewind-to-here. A Legal section shows NOTICE.

## Phase 1 UI (M6, Friends & Fables layout)
```
┌──────────────────────────────── chat (main) ───────────────────────────┬──── sidebar ─────┐
│ GM: The cellar door creaks open…                                       │ Map: Cellar      │
│ Bradley (fighter): /startActivity strike fighter goblin-1              │  [grid 8×6]      │
│ ┌ roll card ─────────────────────────────────────────────┐             │  breadcrumb:     │
│ │ Longsword vs Goblin Warrior  d20 [14] +7 −0 MAP = 21    │             │  World›Town›Inn  │
│ │ vs AC 16 → SUCCESS   damage 1d8+4 [6] = 10 slashing     │             │  ›Cellar         │
│ │ Goblin Warrior 6 → 0 HP · dies   [undo] [details]       │             ├──────────────────┤
│ └─────────────────────────────────────────────────────────┘             │ Party cards:     │
│ engine ⓔ  Bradley ⓟ  override ⚠ badges on each line                    │ HP bar, AC,      │
│ [ input: text or /command ]  [quick actions: Strike ▾ Stride Step End] │ attributes,      │
└────────────────────────────────────────────────────────────────────────┴ ◆◆◇ actions ─────┘
```

- **Chat is the timeline**, a view of the event log: messages, rolls, attacks and damage render as messages and **inline roll cards** (formula, faces, the modifier "why" breakdown on hover, degree, result, pin notes). A paused activity shows a **decision card** (prompt, rules text, options) that posts `resolveDecision`; reaction prompts are the same card with Use / Decline. No dice physics.
- **Input:** free text posts `say`; a `/command` goes through the registry slash parser (commands.md). Quick-action buttons come from `legalCommands` for the current actor, so the UI cannot offer something illegal.
- **Sidebar:**
  - The current map: a grid as plain SVG/CSS squares with tokens (click a token to select, a square to `stride` / `step` / `moveEntity`); theater-of-mind maps list what's here plus child maps.
  - A map-tree breadcrumb.
  - Character cards: HP, temp HP, AC, attributes, action pips, initiative order during an encounter.
  - Clicking a card opens an edit drawer (`setField` / `killEntity` / notes), confirmed as an override.
- **Undo** sits on the latest action's roll card, plus a global "undo last". **Rewind to here** is on any older message; it confirms how many events will be deleted and that a backup will be taken.
- **Log view:** "show log" renders every surviving event with source, actor, authority and causedBy badges.
- **Stack:** React + TS, bundled by Bun (HTML import) and embedded in the binary. One `Bun.serve` WebSocket carrying `CommandEnvelope` up and events down with `seq` for resync: commands push `{type:"events", events}`, undo/rewind push `{type:"resync"}`, a client may send `{type:"sync", after: seq}`. No canvas library in Phase 1.
