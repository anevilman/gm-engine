# UI

## Debug page (now)
An ugly HTML page embedded in the exe at `/debug` (`packages/web/debug.html`). Every control posts a command (`POST /api/campaigns/:id/commands`) or canonical slash text; there is no UI-only logic. It creates and opens campaigns, edits the map tree, spawns and moves entities, edits fields and notes as player overrides, posts chat, adds effects to entities and maps (hook JSON plus ring / blessed-ground / aura presets), starts activities, answers decisions, and shows the live event log with undo and rewind-to-here. A Legal section shows NOTICE.


## Phase 1 UI (M4.2, Friends & Fables layout)
```
┌ top bar ─────────────────────────────────────────────────────────────────────────┐
│ Campaign ▾   World › Town › Inn › Cellar   ⚔ Round 2 · Fighter's turn   ↶ Undo  ☰ │
├ left (260px) ──────┬ center: chat timeline ─────────────────┬ right (≈420px) ─────┤
│ INITIATIVE         │ GM: The cellar door creaks open…        │ MAP: Cellar  [⤢]    │
│ ▶ Fighter   22     │ ┌ Strike: Longsword → Goblin A ───────┐ │ ┌──────────────────┐│
│   Goblin A  17 ☠   │ │ d20[14] +7 −5 MAP = 16 vs AC 16  ✓  │ │ │ . F . G . . . .  ││
│ PARTY              │ │ 1d8+4 [6] = 10 slashing  [why][undo]│ │ │ . . . . # # . .  ││
│ ┌ Fighter ───────┐ │ └─────────────────────────────────────┘ │ └──────────────────┘│
│ │ HP ███████░ 18 │ │ ┌ Decision: Scuttle? ─────────────────┐ │─────────────────────│
│ │ AC 18  ◆◆◇  ⟲  │ │ │ [Use] [Decline]                     │ │ SELECTED: Goblin B  │
│ └────────────────┘ │ └─────────────────────────────────────┘ │ HP 6/6  AC 16  [Edit]│
│ HERE (no combat)   │                                         │                     │
├────────────────────┴─────────────────────────────────────────┴─────────────────────┤
│ [Strike ▾] [Stride] [Step] [Raise Shield] [End Turn]  │ say something or /command │
└────────────────────────────────────────────────────────────────────────────────────┘
```

- **Top bar:** campaign switcher, map breadcrumb, encounter round and whose turn, Undo, and a ☰ menu.
- **Left column:** initiative list; party cards (HP bar, AC, action pips, reaction, conditions); a "Here" list (child maps, NPCs, items on the current map) when not in combat.
- **Center, chat timeline:** a view of the event log. Rolls render as roll cards (hover or "why" shows the modifier breakdown, plus undo). A paused activity is a decision card whose buttons post `resolveDecision`; reaction prompts are the same card with Use / Decline. No dice physics.
- **Right column:** an SVG grid map with an expand toggle that makes it the main pane in combat (chat narrows). A map may carry `background: { asset }`; the image is stretched under semi-transparent grid lines, and tokens are a side-colored ring plus a label. Click a token to select, click a square to `stride`, `step` or `moveEntity`. Below it, the selected-entity panel, with an edit drawer that confirms player overrides (`setField`, notes). The ☰ menu item "Load demo: goblin cellar fight" posts `createMap` / `spawnEntity` / `startEncounter` to set up two goblins on the placeholder cellar art.
- **Bottom bar:** quick actions from `legalCommands` for the selected actor, so the UI cannot offer something illegal. Strike opens a weapon/target picker; clicking a target on the map fills it in. The input posts free text as `say` and `/command` through the registry slash parser (`commands.md`).
- **☰ menu drawers:**
  - Full event log with source, actor, authority and causedBy badges, and rewind-to-here (confirms the event count and the backup).
  - Map-tree editor.
  - Spawn and effect tools (the debug page's hook JSON and presets).
  - Legal / NOTICE.
- **No UI-only logic:** every control posts a command. The old debug page stays at `/debug`.
- **Stack:** React + TS, bundled by Bun (HTML import, no Vite) and embedded in the binary. One `Bun.serve` WebSocket carrying `CommandEnvelope` up and events down with `seq` for resync: commands push `{type:"events", events}`, undo/rewind push `{type:"resync"}`, a client may send `{type:"sync", after: seq}`. Messages are zod-validated. No canvas library in Phase 1.
- **PWA:** the UI is installable. The manifest name is `gm-engine` (never "Pathfinder"), `display` is standalone, and the theme is dark (`#12141a`). Icons are a d20 glyph with the `gm` initials (192, 512, and a maskable 512). A service worker at `/sw.js` is registered only in a secure context. It caches the app shell (HTML, JS, CSS, icons, battlemap art) with network-first HTML so a new build shows up, and it never intercepts `/api` or the WebSocket.
- **Mobile:** below ~900px the three columns become a single pane with Chat / Map / Party tabs at the bottom, above the quick-action bar and command input. Tap targets are at least 40px; tapping a token or square on the map works with touch.

