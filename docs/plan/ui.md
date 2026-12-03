# UI

## Debug page (now)
An ugly HTML page embedded in the exe at `/debug` (`packages/web/debug.html`). Every control posts a command (`POST /api/campaigns/:id/commands`) or canonical slash text; there is no UI-only logic. The map tree is rooted at `worldMapId` and lists children in create/move order (`linkSeq`, then id). It creates and opens campaigns, edits the map tree (create, reparent, set the campaign root, reveal), spawns and moves entities, edits fields and notes as player overrides, posts chat, adds effects to entities and maps (hook JSON plus ring / blessed-ground / aura presets), starts activities, answers decisions, and shows the live event log with undo and rewind-to-here. A Legal section shows NOTICE.


## World tree (M9)
The play UI at `/` has a World control in the top bar (`aria-pressed`) and the same control in the ☰ menu. Opening it is a view toggle: the chat, socket, and campaign bar stay mounted, and the three columns, mobile tabs, and bottom bar hide. The panel reads `GET /api/world-generators` and lists that response (label and license). Create posts `createWorld` with the chosen id and the seed when the seed box is non-empty. The tree is rooted at `worldMapId`. Children come from `mapChildren` (`parentMapId`, then `linkSeq`, then id). Placed entities sit under that map. Activity entities are omitted. Loose / unplaced lists maps with `unplaced` (and their placed children) and entities with `unplaced`. Deferred runs are pending rows on their host (`deferred <generator id>`) and are not rolled. Selecting a node shows name, description, prompt, generationTags, features (name, value, tags, and a pinned mark when the list is non-empty), visibility, and the source generator plus entry index. The source label comes from `GET /api/generators/:id`. A blank stored name stays blank: the tree draws `(unnamed)` and the inspector draws `(blank)`. Link posts `linkWorld`. Each map and entity row, and the inspector, posts `detailItem` for that id. The button reads Detail, or Redetail when the record has a `detailReview`. While that id is running the row reads Detailing.... The inspector shows the status name and description, or the error. While the world view is open the client polls `GET /api/campaigns/:id/linking` and `GET /api/campaigns/:id/detail-item`, and also accepts `linking` and `detailItem` websocket frames. Linking shows `Linking n of m`, and `Linked` when the job is finished, plus an error while one is unresolved. The tree marks `loose`, `fallback`, `noCandidate`, `nameCollision`, `skipped`, `pinned`, and `failed`, and shows the placement reason, the detail reason, model, and attempt, failed tries (`attempt` and `kind`), and each link (`type target: reason`). The inspector repeats the name, description, placement line, detail line, failed tries, and the link list. Editing, pinning, and rerolling are M10. With no campaign open, the panel tells the GM to use the campaign box in the bar, which creates and selects a campaign the same way as the rest of the app.

## GM console (Prep in M10, Run in M18)
The main UI is a console for the human GM, desktop-first, at `/`. It replaces the chat-first layout below as the main frame.

- **Top bar:** campaign switcher, Prep | Run toggle, map breadcrumb, encounter round and whose turn, Undo, AI inbox badge, ☰ menu. Prep | Run is a per-connection view setting like the Debug toggle; it changes no state.
- **Prep mode:**
  - Left: world tree (the map tree editor, same `worldMapId` / `linkSeq` order) and an entity list.
  - Center: entity editor: fields with pin toggles, notes, generated slots with reroll and pin, a "Fill details" button.
  - Right: generator panels (pick a recipe, set the context, roll), table browser, map image panel (prompt, generate, align the grid overlay).
- **Run mode:**
  - Center: the map (image background, grid overlay, tokens, optional blocked squares). Click a token to select, a square to move.
  - Left: initiative and combat tracker. The GM drives every creature; quick actions come from `legalCommands` for the selected creature, as today.
  - Right: log and chat with roll cards, decision cards and the Debug toggle; an AI drawer with the ask box, suggestions inbox and approval queue (accept, edit, reject).
- **Player view** (`/play`, optional, last milestone): revealed entities only, the player's own PC card and quick actions, chat filtered by visibility. Players never get undo, rewind, override or pin. It reuses the mobile tab layout below.
- **Kept from the M4.2 UI:** WebSocket with `seq` resync, roll and decision cards, `legalCommands` quick actions, the SVG map and token clicks, the Debug trace, the PWA, `/debug`.
- **Dropped:** the chat-first Friends & Fables frame as the main layout, and free text sent to an AI as the main input. The command input stays for `say` and `/command`.

## Current play UI (M4.2)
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
│ [Strike ▾] [Stride] [Step] [Crawl] [Stand] [Drop Prone] [Raise Shield] [End Turn] │ say or /command │
└────────────────────────────────────────────────────────────────────────────────────┘
```

- **Top bar:** campaign switcher, map breadcrumb, encounter round and whose turn, Undo, and a ☰ menu.
- **Left column:** initiative list; party cards (HP bar, AC, action pips, reaction, conditions); a "Here" list (child maps, NPCs, items on the current map) when not in combat. Condition badges on tokens, initiative rows and party cards read `fields.attributes`: a true flag prints the slug, a positive number prints the slug and the value. A creature with the `out-of-encounter` tag is struck through. The party list shows PCs when any PC exists; other combatants stay on the initiative list.
- **Center, chat timeline:** a view of the event log. Rolls render as roll cards (hover or "why" shows the modifier breakdown, plus undo). A paused activity is a decision card whose buttons post `resolveDecision`; reaction prompts are the same card with Use / Decline. No dice physics. The header has a Debug toggle (off by default, stored in `localStorage` as `gm-engine.debug`). It is a per-connection view preference: on connect the client sends `{ type: "debug", enabled }`. While it is on, the feed shows every engine event as a raw line and one collapsible monospace trace per command (indented by step depth; rejections in red), and it still shows decision cards and rejection rows. Turning it off restores the summarized feed.
- **Right column:** an SVG grid map with an expand toggle that makes it the main pane in combat (chat narrows). A map may carry `background: { asset }`; the image is stretched under semi-transparent grid lines, and tokens are a side-colored ring plus a label and condition badges. Click a token to select, click a square to `stride`, `step`, `crawl` or `moveEntity`. Below it, the selected-entity panel, with an edit drawer that confirms player overrides (`setField`, notes). The ☰ menu items "Load demo: goblin cellar fight" and "Load demo: fighter vs skeleton + goblins" each create a fresh campaign, then post `createMap` / `spawnEntity` / `startEncounter` on the placeholder cellar art (`examples/goblin-cellar-fight.slash`, `examples/fighter-vs-skeleton.slash`).
- **Bottom bar:** quick actions from `legalCommands` for the selected actor, so the UI cannot offer something illegal. Strike lists each legal variant (weapon, and nonlethal when `legalCommands` includes it) and posts that variant's `params`. Stride, Step, and Crawl arm a square pick and post `startActivity` with that square. Stand, End Turn, and Power Attack are dedicated buttons. Every other offered activity is a button whose label is the legal command's `label`. Crawl appears only while prone and Speed is at least 10 feet; Stand appears only while prone; Stride, Step, and Drop Prone appear only while those activities are offered. The same bar is on the desktop layout and below ~900px. The input posts free text as `say` and `/command` through the registry slash parser (`commands.md`). Recovery-check rolls, death and "Encounter ended" are chat lines from the log. Knocked out and dying lines are the event's `text`, filled from the step's `line` param.
- **☰ menu drawers:**
  - Full event log with source, actor, authority and causedBy badges, and rewind-to-here (confirms the event count and the backup).
  - Map-tree editor.
  - Spawn and effect tools (the debug page's hook JSON and presets).
  - Legal / NOTICE.
- **No UI-only logic:** every control posts a command, except the chat Debug toggle, which only sets that socket's view preference. The old debug page stays at `/debug`. It posts commands only and ignores `trace` messages.
- **Stack:** React + TS, bundled by Bun (HTML import, no Vite) and embedded in the binary. One `Bun.serve` WebSocket carrying `CommandEnvelope` up and events down with `seq` for resync: commands push `{type:"events", events}`, undo/rewind push `{type:"resync"}`, a client may send `{type:"sync", after: seq}` and `{type:"debug", enabled}`. When debug is on for a connection, that socket also receives `{type:"trace", commandId, source, ok, entries}`. Messages are zod-validated. No canvas library in Phase 1.
- **PWA:** the UI is installable. The manifest name is `gm-engine` (never "Pathfinder"), `display` is standalone, and the theme is dark (`#12141a`). Icons are a d20 glyph with the `gm` initials (192, 512, and a maskable 512). A service worker at `/sw.js` is registered only in a secure context. It caches the app shell (HTML, JS, CSS, icons, battlemap art) with network-first HTML so a new build shows up, and it never intercepts `/api` or the WebSocket.
- **Mobile:** below ~900px the three columns become a single pane with Chat / Map / Party tabs at the bottom, above the quick-action bar and command input. The same quick actions and badges render there. The Debug toggle is in the Chat tab, and its control is at least 40px. Tap targets are at least 40px; the map grid is at least 40px per column and scrolls. Tapping a token or square on the map works with touch.

