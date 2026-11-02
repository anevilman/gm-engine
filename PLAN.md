# AI GM for PF2e Remaster rules: Plan v5.4

Date: 2026-10-26. Earlier versions (`PLAN.v1.md` to `PLAN.v4.md`) are kept in `/workspace/pf2e-gm/`, outside the repo. Research clones in `/workspace/pf2e-gm/research/` are read-only and not part of the product repo:

- `research/foundry-pf2e`: blobless sparse clone of `foundryvtt/pf2e` @ `be4ab21` (2026-10-24 18:26 CT).
- `research/mempalace`: depth-50 clone of `MemPalace/mempalace` @ `84582fb` (2026-10-24 23:41 CT).
- `research/P2EVTT`: reference only. **Nothing is ported from it** (see §1.3).

Working codename: **`gm-engine`**. The repo/package names must not contain "Pathfinder"/"PF2e" once public; the product name is an open question (§14).

## What changed in v5.4 (2026-11-01, later)
Agreed with Bradley: **slash commands come from the command registry, with no aliases** (§7.14, milestone M3.3, inserted before M4). Every command is `/<commandKind>` (case-insensitive), parsed by the command's own `defineCommand` (`slash: { usage, parse }`, or a default parser from its zod schema). All short forms (`/activity`, `/cast`, `/raise`, `/accept`, `/decline`, `/decide`, `/answer`, `/check`, `/effect`, `/uneffect`, `/kill`, `/turnstart`, `/turnend`, `/cancel`) and the `castSpell` / `raiseShield` command kinds are removed. Activities start only with `/startActivity`, and decisions are answered with `/resolveDecision`.

Also in v5.4 (Bradley, 2026-11-01): M3.3 removes all test activities from shipped content (`test-damage`, `test-ruling`, `test-child`, `test-limit`, `engine-steps`, `test-venom-bolt` move to `__fixtures__`; only `strike`, `power-attack`, `raise-a-shield` ship). `/damage` and the pre-queued-step commands run in a command-owned activity (§7.14 item 7). Every hook names an exact step kind, and `on: "check"` is removed (§7.14 item 8; §14 Q12 resolved).

Also in v5.4, later (Bradley, 2026-11-01): **all game systems are activities, steps and hooks** (§7.14 item 9). **Conditions are not a thing**: they are attributes on an entity plus hooks (item 10). `consequences.ts` becomes after-hooks in World core-rules content (item 11), turns become `start-turn` / `end-turn` activities (item 12), and `test-content.ts` moves to fixtures (item 13). **There are no existing campaigns:** pre-release schema changes just bump the version, old files are unsupported, and M3.3 does no migration or back-compat work.

## What changed in v5.3 (2026-11-01)
Agreed with Bradley on 2026-11-01; replaces parts of the v5.2 activities design (§7.13, M3.2):
1. **No generators or `yield`.** `run(a, step)` is a plain function called with a step counter (first call is step 0). It returns `{ do: Step[], next }` or `{ do?, done: true }`. The runner queues the returned steps, stores `next` in `a.step`, and calls `run` again once those steps have resolved.
2. **No replay.** Resume after a pause or restart reads `a.step` and the queue from state. The replay-on-resume rule and the replay determinism test are gone, and §14 Q10 is obsolete. A lighter purity lint stays (testability, undo/rebuild consistency).
3. **Named outputs.** Each step's result is stored on the activity under the step's kind name (`a.attackRoll`, `a.rollDamage`, …), replacing `a.check`/`a.damage`. Repeated step kinds use an optional `as` name (§14 Q11, resolved 2026-11-01).
4. **Several activities at once.** `campaign.pending` is one shared queue (per campaign). Reactions can start child activities whose steps go to the front of the queue while the parent waits. "One action in flight" becomes "one top-level activity per actor at a time". Nested child activities are part of M3.2 (§14 Q8).

## What changed in v5.2 (2026-10-29)
Design agreed with Bradley on 2026-10-29: **activities** (§7.13, milestone M3.2). A game action (Strike, Power Attack, Cast a Spell, a monster ability) becomes an activity template file `<kind>.activity.ts` whose `run()` is a deterministic generator that yields steps. Starting one (`/activity`) creates a short-lived `activity` entity that holds the activity's state and replaces `PendingAction`. Branching moves out of the runner into activity code (the `on` branch map goes away), reactions can trigger on any step and write to the activity entity, and Shield Block becomes an ordinary reaction. A paused activity resumes by replaying `run()` against the logged step results (replaced in v5.3: no replay). §7.3/§7.4 describe the M3 model that M3.2 replaces; §14 gains questions 8–10, all resolved by Bradley the same day (nested child activities `causedBy` the parent step; no overrides: generated activities and steps are first-class and any duplicate kind fails the build; a replay mismatch cancels with a note). M3.2 is inserted before M4 (§13).

## What changed in v5.1 (2026-10-27)
Override is no longer player-only. **Any field can be pinned by a player at any time; a pinned field cannot be modified by the rules engine (steps, hooks, consequences); only an override-level command can modify it, whether a player or the AI sends it** (Bradley, 2026-10-27). `pin`/`unpin` stay player-only. AI overrides are logged with `source: ai`, flagged in the chat timeline, and players can undo them like anything else.

## What changed from v4
M0 and M1 are done. v5 adds the rules engine design (§7), decided with Bradley on 2026-10-26, and resequences the remaining milestones around it.

1. **Authority is fixed** (§5.3, §7.2). An override (player or AI) applies its patches and fires no rules, hooks or consequences. Pins block every writer except an override (player or AI): direct writes are rejected, and an engine step or hook that would write a pinned field skips that one write and notes it in the event, while the rest of the action resolves.
2. **Consequences are event-driven** (§7.2). Rules fire on the step that caused a change (damage dropping HP to 0), not on "state currently looks like X". The M1 `nextSoftFix` state-scanning loop goes away in M2. Hard invariants stay reject-only.
3. **Actions are step queues** (§7.3, §7.4). An action expands into small steps that branch on outcomes. The pending queue is persisted state; undo removes a whole action, even a half-finished one.
4. **Effects carry hooks** (§7.5–§7.7). Conditions, spell effects, feats, stances and runes are effect instances on entities. Hooks are data of five fixed kinds, never code. Effective stats are computed with PF2e stacking and a "why" breakdown.
5. **Decision pauses** (§7.8) handle what code can't resolve. A human (Phase 1) or AI (Phase 2) answers with step atoms from the same vocabulary. This is the Phase 2 AI interface.
6. **Risks and guards** are listed in §7.10, including "a new step type needs two real uses".
7. **Milestones resequenced** (§13): M2 Rules core I, M3 Rules core II, M4 ORC content import, M5 One combat, M6 Server + F&F UI; Phase 2 is M7–M10.

## What changed from v3
1. **Distribution is a single Bun binary** (§12.1). Bun is the runtime, package manager and test runner (`bun test`). It uses `bun:sqlite` and `Bun.serve` with WebSockets, and the Bun bundler builds the React UI.
2. `bun build --compile --target=bun-windows-x64` produces `gm-engine.exe`, which serves the embedded UI on localhost and opens the browser. Windows x64 comes first; Linux/macOS later.
3. Campaign files and backups live in the user data folder (`%APPDATA%\gm-engine\campaigns`). Multiplayer later means joining the host over LAN or a tunnel. Ollama stays separate. Tauri is optional later. CI builds the Windows exe.

## What changed from v2
1. **Storage is one SQLite file per campaign** (§5.1). Tables: versioned immutable `templates`, `events`, `event_perceivers`, and `entities`/`maps`/`encounters` projections updated in the same transaction. The log rebuilds the projection, there are periodic snapshots, and a CI test checks rebuild == live.
2. **Patch-less events are normal.** Examples are `/roll`, an attack roll (damage is a separate event `caused_by` it) and chat. Chat lines are `message` events, and the chat pane is a view of the log.
3. **Rewind and undo really delete** (§5.4). There is a file backup before every rewind. Undo = the latest action plus its caused_by chain. Branch = copy the file. Memories derived from deleted events are deleted.

## What changed from v1

1. **Build order.** Phase 1 is a fully player-driven slice with no AI at all. Players can do everything themselves: move things, start combat, kill a character, edit any value. Phase 2 adds Jev, the director, NPC voices and memory, and they all use **the same typed commands players use**.
2. **Game state is the foundation.** The model is a world of entities placed in a tree of maps. The encounter is no longer the whole model. Each entity has engine-read structured fields plus free-text notes that the engine never reads.
3. **One command layer, three sources.** Every change is a typed command (Zod schema). A command produces events tagged `engine | ai | player`. Players have final authority through override commands. After any override the engine re-checks invariants (v5: hard invariants only; an override fires no rules, §7.2). The log supports audit, undo, rewind and replay. It lives in one SQLite file per campaign (§5.1).
4. **The AI can write narrative state directly.** During an encounter, mechanical changes must go through engine actions. Outside an encounter the rules are looser but still logged and validated.
5. **UI follows the F&F layout.** The main pane is chat, with dice results shown inline as roll cards. No 3D dice. The sidebar shows the map and character cards.
6. **Licensing is done properly from M0.** Import ORC content only, include a NOTICE, strip Reserved Material, and keep the trademark out of the name.
7. **Nothing comes from P2EVTT.** All code is new.
8. **New Memory section (§11).** The event log is the truth. Memories are derived from it and can be rebuilt. MemPalace is not adopted.

## Phase 1 scope guard (read before adding anything)

The main risk is building a VTT before the AI exists. Phase 1 exists to prove three things: the state model, the command and event layer, and one correct PF2e combat. The UI is a thin client over commands. **Not in Phase 1:**

- Map image upload, fog of war, walls/LOS, drawing tools.
- A token art pipeline, animations, sound.
- A character builder (one hand-authored L1 fighter only), spells, an inventory UI beyond a list.
- Accounts/auth (one shared table and a "who am I" picker), multiple campaigns, mobile layout.

The M3 test spell and Raise a Shield effect (§7.4, §13) are hand-written fixtures for the step queue, not a spell system.

Rule of thumb: if a feature can't be expressed as an existing command plus a minimal view, it waits. Every UI button calls a command that also exists as a chat slash-command and in the CLI. **No UI-only logic.**

---

## 1. Findings kept from v1

### 1.1 Foundry PF2e system data

- **Format.** One JSON file per document under `packs/pf2e/<pack>/`: `{_id, name, type, img, system, items[]}`.
- **NPCs.** NPC stats are in `system.attributes` (AC, HP, speed, IWR; `weaknesses` may be `null`), `system.saves`, `system.perception`, `system.skills`, `system.traits.size.value` (`sm|med|…`) and `system.details.level`.
- **NPC attacks** are embedded `melee` items, ranged attacks included. Each has `bonus.value`, `damageRolls{damage:"1d6+2", damageType}` (the modifier is already included), `traits.value` (`agile`, `deadly-d10`, `reach-10`) and `range.increment` for ranged.
- **Conditions** (43): `isValued`, plus rule elements. Examples: frightened = status −N to all; off-guard = −2 circumstance to AC; prone = −2 attack and grants off-guard. Decrement and expiry logic is in Foundry's TS code, not in the data; we express it as timing hooks (§7.5).
- **Actions and monster abilities** are prose HTML with enrichers (`@UUID`, `@Damage`, `@Check`, `@Localize` → `static/lang/en.json`). They can't be executed. Every action we support is written by hand as a step list over built-in step types (§7.3).
- **License tag:** `system.details.publication.license` (actors) / `system.publication.license` (items).
  - Monster Core 492/492 ORC; conditions 43/43 ORC.
  - actions 491 ORC / 92 OGL; classes 28/1; ancestries 34/17; ability glossary 47/8.
  - Legacy bestiaries are OGL.
- **Repo license:** the code is Apache-2.0. The README says Paizo content is used under a Paizo–Foundry agreement (old OGL wording).

### 1.2 Jev (TypeSafe AI)

Official docs are at `docs.typesafe.ai` (`/llms.txt`). `jevplayground.com` is an independent site.

- `POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer $TYPESAFE_API_KEY`, body `{model, state, questions:{id:{type, instructions, criteria?}}}`.
- **Models:** `jev-latest` → `jev-1.13.0`; `jev-preview` → `jev-1.14.0` (2026-10-14). Pin a versioned ID.
- **Question types:**
  - `noul` → P(yes).
  - `choice` → `{choice, probabilities, confidence}`, up to 255 options.
  - `score` → 1–10 ordered levels.
  - `box`: images, experimental.
- Many questions per request against one shared state, evaluated independently.
- **Limits:** 64k tokens/request, 32k/question (262k with `TypeSafe-Danger-Zone-Long-Context`). 32 MiB body. Errors 429 + `retry-after`, 529.
- **Cost:** $0.042 per 1M input tokens, output free.
- **SDK:** `@typesafe-ai/sdk` v0.7.0 (Node ≥ 20). The Vercel AI Gateway route uses a different wire format (`boolean`/`probability`).
- **Weak spots:** math/counting, numeric comparison, dates, multi-hop indirection, large irrelevant state, adversarial input, literal reading, contradictory criteria, **first-option bias in Choice**.
- **Not published:** latency, self-serve key availability, retention defaults, calibration of `confidence`.

### 1.3 P2EVTT

It was surveyed in v1: about 9k lines, MIT, no tests, no rules beyond dice and degree of success. **Decision: nothing is reused, including `dice.ts`, Pixi and Fastify code.** Everything is written fresh against this plan.

---

## 2. Licensing (M0, not later)

The product may go public or commercial, so these are build-time gates, not docs chores.

1. **ORC-only import.** The importer accepts a document only if `publication.license === "ORC"` (and `remaster === true`). Everything else is skipped and counted in an import report. A unit test feeds it an OGL doc and asserts that it is dropped.
2. **Strip Reserved Material.** Reserved Material means Paizo's setting lore, proper nouns, deities, places, named NPCs and art.
   - Drop `publicNotes`, `blurb`, `description` flavor HTML and `img`.
   - Keep only mechanical text for actions/abilities. Render enrichers to plain text.
   - Run a **denylist check** (Golarion place names, deities, named NPCs, factions; seeded list in `content/reserved-denylist.txt`) over all generated strings. The build fails on a hit unless the string is allow-listed with a reason.
   - Generic creature names ("goblin warrior", "skeleton guard") are fine.
3. **`NOTICE` file** in the repo root and an in-app "Legal" screen:
   - The ORC Notice verbatim: "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067 and available online at various locations. All warranties are disclaimed as set forth therein."
   - Attribution for each Paizo source actually imported (Player Core, GM Core, Monster Core © Paizo Inc., with designers/authors as Paizo requests).
   - Our own attribution line.
   - A **Reserved Material notice** for our own setting/brand.
   - Apache-2.0 attribution for the Foundry PF2e system (the source of the JSON), including its NOTICE if present.
4. **ORC share-alike on mechanics.** Generated rules data (`content/data/**`) is Adapted Licensed Material and ships under ORC. Engine code gets our own license (TBD), with a lawyer read before any commercial release. Generated files carry `source: {pack, foundryId, foundryCommit, license:"ORC"}`.
5. **Trademark.** No "Pathfinder" in the product name, logo, domain or store listing. If we ever say "compatible with", check Paizo's current compatibility-license terms first. ORC grants no trademark rights.
6. **AoN** is for human cross-checking only, never an ingest source (it's a website with its own terms).

---

## 3. Architecture overview

```
           ┌──────────── Phase 1 ────────────┐    ┌──────── Phase 2 ────────┐
 UI chat / sidebar ─┐                                 Jev gate  director  NPC voices
 CLI / slash cmds  ─┼─► Command (zod) ─► Policy ─► Handler ──► Events ─► Log (campaign.sqlite)
 (later) AI tools  ─┘     source+actor   (who may      │  engine actions      │
                                          do what)      │  narrative writes    ▼
                                                        │  overrides       fold → WorldState
                                                        ▼                      │
                                   step queue + effect hooks (§7) ──► step events (caused_by)
                                                        ▼
                                              hard invariant check (reject only)
                                                                               │
                                     projections: chat feed, sidebar view, journal, memories
```

- **WorldState** is a pure value: `fold(events)`.
- **Commands** are the only entry point. Player, CLI, UI and AI all send the same `Command` union. The source is attached by the transport, never by the caller's payload.
- **Policy** decides, per `(source, command, state)`, whether a command is allowed, needs override, or must be routed through an engine action.
- **Handlers:**
  - *Engine actions* (Strike, Stride, StartEncounter…) expand into a step queue (§7.3). Steps are pure rules code using the seeded RNG; hooks on active effects modify and extend them.
  - *Narrative writes* (move, spawn, notes, maps) are schema-validated patches.
  - *Overrides* may come from a player or the AI and are higher authority. They apply their patches directly and fire no rules (§7.2).
- **Invariants** run after every command and only reject (hard, structural). Consequences (HP 0 from damage → dying/dead) are steps of the action that caused them, emitted as `engine` events with `causedBy` (§7.2). v4's state-scanning soft fixes are gone.
- **Projections** are derived and rebuildable from the log: chat feed, sidebar, journal, memories (Phase 2).

## 4. World state model

### 4.1 Maps form a tree
- There is exactly one root, `world` (kind `region`, theater-of-mind). Every other map has exactly one parent. Examples: World → Riverlands → Millbrook → Rusty Tankard → Cellar.
- A map is either **theater-of-mind** (no coordinates; entities are just "in" it) or **gridded** (`grid: {cols, rows, squareFt: 5, blocked: Square[]}`; entities may have `{x,y}`).
- Combat in Phase 1 requires a gridded map. Theater-of-mind combat (range bands) is deferred.
- Moving between maps is a command (`moveEntity` with `to: {mapId}`). Entering a gridded map without coordinates puts the entity "on the map, unplaced" until it is positioned.

### 4.2 Entities
Every thing is an `Entity`: PC, NPC, creature, item, container, door/feature. There are two layers:
- **`fields`** are structured data the engine reads and writes: HP, AC, saves, effects (conditions included, §7.5), strikes, inventory, position. They are validated by Zod per entity kind.
- **`notes`** are plain text for players and the AI. **The engine never reads notes.** There are two of them: `public` (players see it) and `gm` (hidden from players' view, visible to the director). NPC `persona` is also text.
- **Conflict rule:** structured fields win over notes. Notes describe ("limps from an old wound", "hates the mayor") and don't restate numbers ("has 12 HP"). A lint in the notes command warns when notes contain stat-like numbers (`\d+\s*(hp|ac|dc)`) and returns the warning to the caller (player UI or AI tool result).

### 4.3 Location
`Location = {kind:"map", mapId, at?: Square} | {kind:"carried", by: EntityId}`. An item in a chest is carried by the chest entity. Inventory is derived (entities whose location is `carried.by = me`), so nothing is duplicated.

### 4.4 Perception (needed by memory in Phase 2, cheap to add now)
Every event gets its perceivers, computed at append time and stored as rows in the `event_perceivers` join table (§5.1). The rule: entities in the same map node (not unconscious/dead), plus the actor. Hidden/secret GM events have no perceiver rows and `visibility: "gm"`. Phase 1 only stores these rows. Phase 2 per-NPC memory depends on it. This is a deliberate exception to the scope guard, because backfilling perception later is impossible.

---

## 5. Storage, events, authority, rewind, replay

### 5.1 One SQLite file per campaign

Each campaign is `campaigns/<id>/campaign.sqlite` under the user data folder (`%APPDATA%\gm-engine\` on Windows, §12.1), opened with `bun:sqlite` (WAL). Branching a campaign means copying that file. Tables:

| Table | Columns | Notes |
|---|---|---|
| `campaign` | `id, name, schema_version, rng_state, pending` | One row. `rng_state` and `pending` (the paused action's step queue, §7.3; added in M3) are part of the projection and are rewound with it. |
| `templates` | `id, kind, version, source, license, data JSON`; PK `(id, version)` | Immutable. Re-import adds a new version and never edits a row. `license` must be `ORC`. `source` = `{pack, foundryId, foundryCommit}`. |
| `events` | `seq PK, campaign_id, ts, source, actor, authority, command JSON, patches JSON, inverse_patches JSON, caused_by, dice JSON` | `command` holds `{cmdId, type, payload, visibility}`. `patches` may be `[]`. `dice` holds `RollRecord[]` or null. |
| `event_perceivers` | `event_seq, entity_id`; PK both; FK `event_seq → events.seq ON DELETE CASCADE` | Join table instead of a `perceived_by` column. Indexed on `entity_id` for per-NPC memory queries. |
| `entities` | `id PK, kind, template_id, template_version, map_id, x, y, state JSON` | Projection. `state` = HP, effects, overrides/pins, notes, carried-by, other fields. Instances record the template version they were spawned from. |
| `maps` | `id PK, parent_id, name, kind, grid JSON, notes JSON, effects JSON` | Projection of the map tree. `effects` is schema v4 (M3.1), `TEXT NOT NULL DEFAULT '[]'`. Older files gain the column in the migration transaction; rows are kept. |
| `encounters` | `id PK, map_id, round, order JSON, turn_index, turn JSON, active` | Projection. At most one active encounter. |
| `snapshots` | `seq PK, state JSON` | Full projection every N events (start at 200) for fast rebuild/rewind. |
| `memories`, `memories_fts` | see §11 | Phase 2. Derived from events. |

Rules:
- **One transaction per command.** It inserts the event rows plus their `event_perceivers` rows and applies the patches to `entities`/`maps`/`encounters`/`campaign`. Readers never see a half-applied command.
- **The projection can always be rebuilt.** Rebuild = load the latest snapshot ≤ target, then fold the remaining events. **CI test:** for random command sequences, `rebuild()` produces projection tables byte-equal (canonical JSON) to the live ones.
- **Templates are never mutated.** Entities point at `(template_id, template_version)`. A new import doesn't change existing instances unless a player runs an explicit `upgradeTemplate` command, which is logged.

### 5.2 Events
- `source ∈ engine | ai | player`. `actor` is the specific player id, AI agent (`director`, `npc:<id>`, `jev`) or `engine`.
- **Events without patches are normal:**
  - a plain `/roll` is one event with `dice` and `patches: []`;
  - a chat line is a `message` event (speaker, text, perceivers, no patches);
  - a Strike's attack roll is its own event (dice, no HP patches);
  - damage is a separate event with `caused_by` = the attack event, carrying the dice and the HP patches;
  - consequences (dying, death, encounter end) are further steps of the same action, chained from there (§7.3).
- **Every step of an action is one event**, `caused_by` the action's root event. Inline rolls fill the event's `dice` slot. A write skipped because of a pin is recorded as a note on that event (§7.2).
- **The chat pane is a view of the log.** It renders `message` events, dice events and engine results filtered by visibility. There is no separate chat store.

### 5.3 Authority and invariants
Changed in v5; the full rules are in §7.2.
- **Authority order:** `ai < engine < player < override`.
  - A normal player action, such as declaring a Strike, has `authority: player`. The resulting rolls and damage are `source: engine` with `caused_by` pointing at the player's event.
  - `override` is available to players and the AI. **An override applies its patches directly and fires no rules, hooks or consequences.** AI overrides are logged `source: ai`.
- **Pins.** A player can pin any field path (an `override` with `pin: true`, or `pin`). Nothing except an override (from a player or the AI) writes a pinned path:
  - direct writes (narrative commands, AI `setField`) to a pinned path are rejected with `pinnedByPlayer`;
  - an engine step or hook skips that one write, notes it in the event ("hp pinned, 8 damage not applied"), and the rest of the action resolves.
  - Unpinning is a player command. (M1 only enforces pins against AI writes, in `policy`; M2 adds the engine side.)
- **Hard invariants** run after every command, override included, and only reject: schema violations; references to missing entities; cycles in the map tree; an entity carried by itself; `hp.current < 0`; encounter references.
- **Consequences are event-driven**, not derived from state: damage that leaves a creature at 0 HP pushes a death step; an override that sets HP 0 does nothing more. The M1 soft-fix loop (`nextSoftFix`) that scans state is replaced in M2 (§7.1).
  - Consequence events carry `source: engine, caused_by: <root seq>`, so the UI shows "Bradley: Strike → 9 slashing → Goblin dies".
  - "Kill" is a player action (`killEntity`). It runs as an action: it adds the `dead` effect and its consequences follow (removed from initiative, encounter ends if one side has no one left). Setting `dead` by override just sets it.

### 5.4 Rewind and undo (real deletes)
The log is the truth, but it isn't append-only forever. Players can cut it back.

- **Rewind to event X** (`rewind {toSeq: X}`, player-only):
  1. File-level backup of the campaign SQLite file, using `VACUUM INTO` (a consistent copy even in WAL mode), to `campaigns/<id>/backups/<ts>-pre-rewind-<X>.sqlite` in the user data folder. If the backup fails, the rewind is aborted.
  2. In one transaction, `DELETE FROM events WHERE seq > X`. This cascades to `event_perceivers`. Also delete snapshots with `seq > X` and memories derived from any deleted event (any `source_seq > X`).
  3. Rebuild the projection from the latest snapshot ≤ X plus the remaining events.
- **Undo** = rewind one action plus its consequence chain. The target is the latest top-level command (an event with no `caused_by`) together with every event that transitively has `caused_by` pointing into it. Since it is the latest action, that's "rewind to the seq just before it".
  - Fast path: apply the stored `inverse_patches` in reverse order and delete the rows, instead of a full rebuild.
  - The CI rebuild-equality test covers the fast path.
  - Undoing something older than the latest action means a rewind to before it, and the UI says how many later events that will delete.
  - The pre-rewind file backup is taken for undo too.
  - An action paused mid-queue is undone as a whole: undo rewinds to just before the root of the latest event's tree (§7.3).
- **Getting back what was deleted** means restoring a backup file. No log entries remain for rewound events, and nothing is kept in the live campaign for them.
- **Branching** a campaign = copying the SQLite file, e.g. to try a different choice, then rewinding the copy.
- **Replay.** `fold(initial, events)` gives the same projection, because rolls are stored as faces in `dice` and are never re-rolled. Re-simulation (re-running commands from a seed) is a test tool for engine determinism.
- **Audit.** The chat feed can toggle "show log", which renders every surviving event with source, actor, authority and caused_by badges.

## 6. Commands (the single API for players, CLI, UI and AI)

Every command has a Zod schema, a JSON-schema export (the future AI tool definition), a handler, and a policy entry. The same object becomes:
- a slash command named after the command's kind (`/startActivity strike fighter goblin-1`, `/rollCheck fighter perception dc 15`; §7.14, from M3.3; no aliases),
- a UI button payload,
- a CLI line,
- in Phase 2, an LLM tool / Jev option.

| Group | Commands | Kind | Player | AI (Phase 2) in encounter | AI outside encounter |
|---|---|---|---|---|---|
| Chat | `say`, `narrate`, `whisper` | narrative | ✓ | ✓ | ✓ |
| Dice | `roll {formula, label?, visibility}` (free roll) | engine | ✓ | ✓ (gm-visible by default) | ✓ |
| Checks | `rollCheck {entity, stat, dc?}` (perception/skill/save) | engine | ✓ | ✓ | ✓ |
| Maps | `createMap`, `editMap` (grid, blocked squares), `moveMap` (reparent) | narrative | ✓ | ✓ | ✓ |
| Entities | `spawnEntity {templateId or freeform}`, `removeEntity`, `moveEntity {to: Location}` | narrative | ✓ | ✗ for participants (use `stride`/`step`); ✓ others | ✓ |
| Notes | `editNotes {entity, which: public/gm/persona, text}` | narrative | ✓ | ✓ (cannot edit player-pinned notes) | ✓ |
| Fields | `setField {entity, path, value}` | mechanical | ✓ (as override; no rules fire) | ✗ (`useEngineAction`) | ✓ limited allow-list (e.g. `gold`, `inventory`, healing via `rest`), validated |
| Effects | `addEffect {target, effect}`, `removeEffect {target, effectId}` | engine (action: hooks and consequences run) | ✓ (as override: just written) | ✗ (`useEngineAction`) | ✓, validated |
| Decisions | `resolveDecision {rootSeq, decisionId, answer}`, `cancelAction {rootSeq}` | engine | ✓ (decider; cancel is player-only) | ✓ `resolveDecision` for decisions it owns (Phase 2) | ✓ |
| Encounter | `startEncounter {mapId, participants}`, `endEncounter` | engine | ✓ | ✓ | ✓ |
| Actions | `startActivity {activity, actor, targets}` with activity kinds `strike`, `stride`, `step`, `stand`, `dropProne` (+ stretch `raise-a-shield`, `demoralize`, `trip`), and `start-turn` / `end-turn` (§7.13, §7.14 item 12; activity kinds are not command kinds) | engine | ✓ for own PC / any as override | ✓ for creatures it controls | n/a |
| Override | `override {inner: Command}` (applies patches, fires no rules, writes pinned paths) | override | ✓ | ✓ (logged `source: ai`, flagged in chat, player-undoable) | ✓ (same; v5.1: AI override allowed anytime, but not `pin: true` or player-only inner commands) |
| Authority | `pin`, `unpin`, `killEntity`, `undo`, `rewind {toSeq}`, `upgradeTemplate` | override | ✓ | ✗ | ✗ |

Policy is a pure function `policy(state, source, actor, cmd) → allow | deny(reason) | requireOverride`. It also rejects engine actions with `actionPending` while another action is paused (§7.3; from M3.2, only when the same actor already has an unfinished top-level activity, §7.13). In Phase 1 every source is a player, but the AI rows are written and tested now. A player calling `setField` gets a confirm-and-override prompt in the UI, which is the "you're changing the rules" moment.

## 7. Rules engine design

Decided with Bradley on 2026-10-26. This replaces the v4 model where, after every command, the engine scanned the whole state and "fixed" whatever looked wrong (the M1 `nextSoftFix` loop in `packages/core/src/invariants.ts`).

### 7.1 Goals, and why the M1 model changes

- **Most of the game resolves without intelligence**, human or AI. Coded coverage will plateau around the common ~80% of content (basic actions, conditions, monster Strikes, common spells and feats). The rest goes through decision pauses (§7.8) by design. That is expected, not a failure.
- **Every number can be explained:** which roll, which modifiers, which effect.
- **Everything the rules do is data in the log**, so undo, rewind, replay and audit keep working unchanged.

Problems with the M1 state-scanning loop:
1. Removing `dead` from a 0-HP creature by override re-killed it on the next command, because the loop only sees "HP 0 and not dead".
2. Nonlethal was impossible: any creature at 0 HP becomes dead.
3. Pins only stop AI writes (in `policy`). The engine's own derived writes ignore them.

The fix is the authority rules in §7.2 plus event-driven consequences: a rule fires on the step that caused a change, not on what the state happens to look like.

### 7.2 Authority (Bradley's decisions)

- **An override bypasses all rules.** An `override` (player or AI) applies its patches directly. It fires no steps, no hooks and no consequences. Only policy (players and AI may override; narrative-only sources may not) and the hard invariants apply. Override HP to 0 and the HP is 0; nobody dies. A player who wants the consequences uses an action instead (`killEntity`, or damage through an action).
- **Pins block everything except an override.** Players can pin any field path. A pin covers the path and everything under it (`fields.hp` covers `fields.hp.current`), as `pathsConflict` already does.
  - An override writes pinned paths, whether a player or the AI sends it.
  - A direct-write command (narrative write, AI `setField`, a player's non-override `moveEntity`/`editNotes`) that touches a pinned path is rejected with `pinnedByPlayer`. A player can resend it as an override.
  - An engine step or hook that would write a pinned path still resolves (rolls, chat, its other writes), but that single write is skipped and the event records a note, e.g. `"hp pinned, 8 damage not applied"`. The action is not rejected.
- **Consequences are event-driven.** Damage that leaves a creature at 0 HP pushes a `die` step (or `knockOut` if the damage was nonlethal, or `startDying` for a PC) as part of that damage step. An override that sets HP 0 is not a damage step, so nothing fires. A creature whose `dead` was removed by override stays alive at 0 HP until something damages it.
- **Hard invariants stay, reject-only.** Schema, unknown refs, map-tree cycles, carry cycles, `hp.current < 0`, encounter refs. They run after every command, override included. They reject; they never write. The old soft clamps move into the steps that could cause them (damage takes temp HP first and floors at 0; `spendActions` can't go below 0 and nothing sets more than 3).
- **Hooks are tolerant.** Every hook and consequence checks its preconditions against the current state and does nothing if they don't hold. Examples: the frightened end-of-turn decrement when an override already removed frightened; a recovery check on a PC an override made not dying. Hooks never "fix" overridden state.

| Writer | Steps, hooks, consequences | Pinned path |
|---|---|---|
| `override` (player or AI) | none | written |
| Action (player or AI): `strike`, `killEntity`, `addEffect`, … | yes | write skipped + note |
| Direct write (narrative commands, AI `setField`) | none (validated only) | rejected `pinnedByPlayer` |
| Engine step or hook | yes | write skipped + note |

### 7.3 Actions are step queues

> **Superseded by §7.13 in M3.2.** This is the M3/M3.1 model as built. The step pipeline, one-event-per-step, whole-action undo, and loop limits carry over. `PendingAction` is replaced by activity entities and a shared queue in `campaign.pending`, and "one action at a time" becomes one top-level activity per actor (§7.13 item 6).

A game action (Strike, Cast a Spell, Raise a Shield…) expands into a queue of small resolution steps, e.g. `spendActions(2)`, `check(attack)`, `rollDamage(2d6 poison)`, `applyDamage`, `check(fortitude save)`, `addEffect(nauseated)`.

```
pop step
 → re-check its preconditions (skip with a note if they fail)
 → before-step hooks (may modify the step, or turn it into a decision pause)
 → resolve (dice from the seeded campaign RNG)
 → write one event: caused_by the action's root event, dice in the event's dice slot,
   patches minus pinned writes, notes for skipped writes
 → push the follow-ups this step's outcome selects (§7.4) and its built-in consequences
 → after-step hooks (may push steps to the front, modify later steps, or cancel the rest)
 → next step, until the queue is empty or paused
```

```ts
export type StepKind =                     // closed set; see §7.10 rule 2 for adding one
  | "spendActions" | "check" | "rollDamage" | "applyDamage" | "heal"
  | "addEffect" | "removeEffect" | "adjustEffect"
  | "startDying" | "knockOut" | "die"
  | "reaction" | "needsDecision";          // pauses (§7.8); "move" etc. arrive with M5

export interface Step {
  id: string;                              // stable inside the action, so hooks can target later steps
  kind: StepKind;
  params: Record<string, unknown>;         // validated per kind by a zod schema
  on?: Partial<Record<Outcome, Step[]>>;   // follow-ups chosen by this step's result (§7.4)
  depth: number;                           // branch/hook nesting, for the depth limit
}
export type Outcome = Degree | "hit" | "miss" | "always";

export interface PendingAction {
  rootSeq: number;                         // event that declared the action; all step events are caused_by it
  actor: EntityId;
  queue: Step[];                           // front = next
  paused?: { stepId: string; decision: DecisionRequest };   // §7.8
  stepsRun: number;
}
// WorldState gains `pending: PendingAction | null` (stored as `campaign.pending JSON`).
```

Rules:
- **One command, one transaction.** The command that declares an action runs the queue until it is empty or paused. A `resolveDecision` command resumes it.
- **The pending queue is state.** Changes to `pending` are ordinary patches in the step events, so fold, rebuild, snapshots and undo cover it. A paused action survives a restart.
- **Undo removes the whole action:** the root and every `caused_by` descendant, including a half-finished one. Commands that answer a pause are recorded `caused_by` the root. Undo rewinds to just before the root of the latest event's tree, so anything else that happened during a pause (a chat line, an override) is deleted with it. The UI says how many events that is, as for any rewind (§5.4).
- **One action at a time.** While an action is paused, other engine actions are rejected with `actionPending`. Allowed during a pause: chat, notes, `override`, `pin`/`unpin`, `undo`, `rewind`, `resolveDecision`, `cancelAction`.
- **Override during a pause** is allowed. When the action resumes, the pending step's preconditions are re-run; if they no longer hold (the target is gone, the shield is no longer raised), the rest of the action is cancelled with a note.
- **Loop limit.** At most 200 steps per action and depth 16 (tunable constants). Exceeding either rejects the command, so nothing from it is written (`depthLimit`). This is a guard against hook bugs, not a game rule.

### 7.4 Steps branch on outcomes

> **Superseded by §7.13 in M3.2.** Branching moves into the activity's step-indexed `run(a, step)`; the `on` map and its `hit`/`miss`/`always` aliases are removed (migration note in §7.13). Degree rules below are unchanged.

A step's result selects its follow-ups, so the action is a small tree, not a fixed list: damage only on a hit, double damage on a crit, condition severity by save degree. Degrees come from the check rules: success at DC or above, crit success at DC+10, failure below DC, crit failure at DC−10 or lower; a natural 20 moves the degree one step up and a natural 1 one step down.

The M3 test spell (hand-written freeform content, two actions, attack roll, 2d6 poison, Fortitude save, nauseated by degree):

```ts
const fort = (target: string): Step => ({
  id: "save", kind: "check", depth: 1,
  params: { who: target, stat: "fortitude", dc: "$casterSpellDC" },
  on: {                                       // degree from the target's point of view
    failure:     [{ id: "naus1", kind: "addEffect", depth: 2, params: { target, effect: "test-nauseated", value: 1 } }],
    critFailure: [{ id: "naus2", kind: "addEffect", depth: 2, params: { target, effect: "test-nauseated", value: 2 } }],
  },
});
const testVenomBolt = (target: string): Step[] => [
  { id: "cost", kind: "spendActions", depth: 0, params: { n: 2 } },
  { id: "atk", kind: "check", depth: 0, params: { stat: "spell-attack", vs: { target, dc: "ac" } },
    on: {
      critSuccess: [{ id: "dmg", kind: "rollDamage", depth: 1, params: { target, formula: "2d6", type: "poison", double: true } }, fort(target)],
      success:     [{ id: "dmg", kind: "rollDamage", depth: 1, params: { target, formula: "2d6", type: "poison" } }, fort(target)],
    } },
];
```

`rollDamage` rolls and pushes `applyDamage`. Splitting them lets resistance, weakness and Shield Block act on `applyDamage` before HP changes.

### 7.5 Effects are state and carry hooks

- Conditions, spell effects, feats, runes, stances and the like are **effect instances attached to entities**. (M3.3, §7.14 item 10: there is no separate condition concept. A "condition" is an attribute at `fields.attributes.<slug>` plus hooks carried by a rules effect.) They are state: added and removed by events, so they are in the log and undoable. `fields.conditions` becomes `fields.effects` in M2; a condition is an effect with `kind: "condition"`.
- **Hooks live on effects.** Adding an effect adds its hooks; removing it removes them. There is no global hook registry of code. For each step the engine collects active hooks with the scope walk in §7.12 (the involved entity, what it carries, other entities on its map and what they carry, then that map and its parents up to World). M3 scanned only the actor and targets; M3.1 is the walk.
- **Hooks are data, never code.** A hook names one of the fixed hook kinds and refers to built-in step types. Content never contains functions or expressions to evaluate. That keeps effects serializable, explainable in the log, and importable from Foundry data (§7.9).

```ts
export interface EffectInstance {
  id: string;                              // `eff_<cmdId>` style, unique per entity
  slug: string;                            // "frightened", "raise-a-shield", "test-nauseated"
  kind: "condition" | "spell" | "feat" | "stance" | "rune" | "item" | "other";
  value?: number;                          // valued conditions (frightened 2)
  source?: { entity?: EntityId; rootSeq?: number };
  duration: Duration;
  hooks: Hook[];
  templateRef?: { templateId: string; templateVersion: number };
}
export type Duration =
  | { kind: "unlimited" }
  | { kind: "rounds"; n: number; endsAt: "turnStart" | "turnEnd"; of: EntityId }
  | { kind: "untilTurnStart" | "untilTurnEnd"; of: EntityId };

export type Hook =
  | { kind: "modifier"; mod: ModifierDef }                                                  // (1) read-time data
  | { kind: "before"; on: StepKind; when?: HookWhen; op: BeforeOp }                         // (2)
  | { kind: "after"; on: StepKind; when?: HookWhen; push: StepTemplate[] }                   // (3)
  | { kind: "timing"; at: "turnStart" | "turnEnd" | "expire"; push: StepTemplate[] }         // (4)
  | { kind: "reaction"; on: StepKind; when?: HookWhen; offer: StepTemplate[]; label: string }; // (5)

export type BeforeOp =
  | { op: "rollTwice"; keep: "higher" | "lower"; tag: "fortune" | "misfortune" }
  | { op: "iwr"; immunity?: string[]; weakness?: { type: string; value: number }[]; resistance?: { type: string; value: number }[] }
  | { op: "reduceDamage"; by: number | "$value"; type?: string };     // Shield Block uses the shield's hardness
export interface HookWhen { self?: "actor" | "target"; damageType?: string; trait?: string; degree?: Degree[] }   // closed set
```

Every hook may set `reach?: "self" | "carrier" | "map" | "aura"`. Absent means `"self"`, so M3 content is unchanged. What each value admits, and the order hooks are collected, is §7.12.

The five hook kinds:
1. **Modifiers**: plain data read when stats are computed (§7.6). Typed bonus/penalty with a selector.
2. **Before-step hooks**: change a step before it resolves. Resistance/weakness changes damage; fortune/misfortune rolls twice.
3. **After-step hooks**: push steps. Persistent damage after a hit; drained lowering max HP.
4. **Timing hooks**: start/end of turn and duration expiry. Frightened decreases by 1 at the end of its holder's turn.
5. **Reaction prompts**: pause the queue for a choice. Attack of Opportunity, Shield Block. A reaction prompt is a decision pause with two or more offered options (§7.8).

### 7.6 Modifiers and effective stats

Effective stats (AC, saves, skills, Perception, attack, speed, DCs) are **computed by one pure function** from base fields plus active effects. They are never stored.

```ts
export interface ModifierDef { slug: string; type: ModifierType; selector: Selector; value: number | "$value" | "-$value" }
export type Selector = "all-checks" | "all-dcs" | "ac" | "attack-roll" | "perception" | "fortitude" | "reflex" | "will"
  | "saving-throw" | `skill:${string}` | "damage" | "speed";

export interface EffectiveStat {
  stat: string; base: number; value: number;
  applied: { slug: string; type: ModifierType; value: number; from: string }[];   // the "why"
  ignored: { slug: string; type: ModifierType; value: number; from: string; why: "stacking" }[];
}
export function effective(state: WorldState, id: EntityId, stat: string): EffectiveStat;
```

- **Stacking (PF2e):** per type (status, circumstance, item) only the highest bonus and the worst penalty apply. Untyped penalties all stack. Untyped bonuses are rare; we stack them as Foundry does and log the reading in `docs/rules-questions.md`.
- **Condition implications** are read-time too, so removing the parent removes them: unconscious ⇒ blinded and off-guard, −4 status to AC, Perception and Reflex; frightened N ⇒ −N status to all checks and DCs; off-guard ⇒ −2 circumstance to AC; prone ⇒ off-guard and −2 circumstance to attack rolls.
- One-time results are not implications. "Falls prone and drops held items on becoming unconscious" is a consequence of the step that applied unconscious, written as events.
- **The "why" breakdown exists from M2.** Roll cards show it on hover and the log stores the applied modifiers in each `RollRecord`. From M3.1 a modifier that comes from another bearer also has `source: { kind, id, name }` and a `from` label that names that bearer (§7.12). The entity's own `self` effects keep the M2 `from` text and omit `source`.

### 7.7 Hook ordering

When several hooks apply to one step:
1. **Fixed order by hook kind:** before-step hooks, resolve, built-in consequences, after-step hooks, then reaction prompts. Timing hooks run at their timing point, in effect-add order.
2. **PF2e rules where they exist:** fortune and misfortune cancel each other; several fortune effects still roll only twice; immunity, then weakness, then resistance; modifiers follow the stacking rules above.
3. **Commutative hooks** (declared per `BeforeOp`/step kind, e.g. extra damage dice) apply in effect-add order; the order doesn't change the result.
4. **Otherwise, a decision pause** asks the affected player (Phase 1: any player, acting as GM) which order to use.

### 7.8 Decision pauses

When a step can't be resolved by code (vague rules text, a creative skill use, a GM ruling, targeting on a theater-of-mind map, an ambiguous hook order), the engine pauses with a `needsDecision` step:

```ts
export interface DecisionRequest {
  id: string;
  prompt: string;                          // what needs deciding, in plain words
  rulesText?: string;                      // the relevant (ORC) rules text
  context: unknown;                        // the relevant state, built by code
  allowed: StepKind[];                     // the vocabulary the answer may use
  options?: { id: string; label: string; steps: Step[] }[];   // pre-built choices (reactions, hook order, DC table)
  bounds?: Record<string, unknown>;        // code-set limits on free params, e.g. DC from the level table
  decider: { kind: "controller"; entity: EntityId } | { kind: "gm" };
}
// answer: { kind: "resolveDecision"; rootSeq: number; decisionId: string; answer: { optionId: string } | { steps: StepAtom[] } }
// StepAtom = a Step without id/depth; the engine assigns them.
```

- The answer is a list of **step atoms** from the same vocabulary, or one of the offered options. They go through the same validation, hooks and pins as code-built steps.
- **This is the Phase 2 AI interface.** In Phase 1 a human answers; in Phase 2 the director (or Jev for offered options) answers with the same command. The AI never sets numbers directly: it picks options or step atoms whose free parameters are limited by `bounds`.
- **Reaction prompts** are a special case: `options` = use / decline, `decider` = the reacting creature's controller.
- A paused action can be ended with `cancelAction` (player-only): the steps already resolved stay; the rest are dropped.

### 7.9 Importing Foundry rule elements

Foundry PF2e content items carry small tagged data objects, which Foundry calls "rule elements", for example `{ key: "FlatModifier", selector: "ac", type: "status", value: 1 }` for "+1 status bonus to AC", or a `Resistance` entry with a damage type and value. They are data, not code, so the M4 importer can map them to our modifier and hook kinds:
- `FlatModifier` → `modifier` (selector and type mapped; a value that refers to the condition's own value, as with frightened, becomes `"$value"`/`"-$value"`).
- `Immunity`/`Weakness`/`Resistance` → `before` hook with `op: "iwr"`.
- Everything else, and anything with Foundry predicates or formulas we don't support, is **flagged in the import report** and the effect falls back to a decision pause or hand-written hooks.

Implement only the kinds our ORC content actually uses.

### 7.10 Risks and guards

1. **Content volume is the real cost, not the engine.** Coverage will plateau (§7.1). Accept it; decision pauses handle the rest.
2. **Step vocabulary creep.** Hard rule: a new step type needs at least two real uses in content. Otherwise use a decision pause.
3. **Hook ordering and interaction bugs.** Every interaction we find gets a scripted-dice scenario test, plus fast-check properties (stacking, effect add then remove restores effective stats, fold determinism with effects and a pending queue).
4. **Targeting and geometry.** Areas, cover, reach and flanking need the map. On gridless maps they become decision pauses (ties to the theater-of-mind question, §14).
5. **Mid-action pause with undo and multiplayer.** Handled by the rules in §7.3: the queue is state, undo removes the whole action, other engine actions are blocked, overrides re-validate.
6. **Overrides producing "illegal" state.** Hooks are tolerant (§7.2); hard invariants only reject structural breakage.
7. **Explainability.** The modifier "why" breakdown (M2) and one event per step (M3) are built early, not bolted on.
8. **Performance.** Not a concern at tabletop scale.

### 7.11 Scope for Phase 1

| Module | Phase 1 | Milestone | Out |
|---|---|---|---|
| rng | Seeded PCG32, serializable, unbiased `int(1..n)` | M2 | |
| dice | New parser: `NdX`, `+/-k`, multiple terms, doubling for crits; returns faces; inline roll events fill `dice` | M2 | Keep-high/low, exploding |
| modifiers / effective stats | status/circumstance/item/untyped; highest bonus + worst penalty per type, untyped penalties stack; selectors; condition implications; "why" breakdown | M2 | Foundry predicates |
| check/degree | d20 + mods vs DC, ±10 bands, nat 20/1 shift one step; `roll`, `rollCheck` | M2 | |
| effects | Effect instances as state, `addEffect`/`removeEffect`, durations stored | M2 | |
| authority | Override bypasses rules; pins block engine/hooks with skip-and-note; event-driven consequences replace `nextSoftFix` | M2 | |
| step queue | Persisted pending queue, outcome branches, depth limit, whole-action undo | M3 | |
| hooks | modifier, before, after, timing, reaction; fortune/misfortune; fixed ordering | M3 | |
| hook scope | effects on any entity or map; reach `self` / `carrier` / `map` / `aura`; scope walk (§7.12) | M3.1 | aura radius |
| decisions | `needsDecision`, reaction prompts, `resolveDecision`, `cancelAction` | M3 | |
| activities | `<kind>.activity.ts` templates with step-indexed `run(a, step)`, `/startActivity`, activity entities replace `PendingAction`, shared queue in `campaign.pending`, several activities at once with child activities started by reactions, named outputs (`a.attackRoll`), resume from `a.step` + queue (no replay), reactions on any step, Shield Block as a reaction (§7.13) | M3.2 | |
| slash + systems | `/<commandKind>` for every registered command (case-insensitive), parsing declared in `defineCommand` or derived from the zod schema, `/<kind> {json}` for any payload, no aliases; `castSpell`/`raiseShield`/`startTurn`/`endTurn` command kinds removed; test activities and `test-content.ts` moved to `__fixtures__`; command-owned activity for `/damage`; exact hook step kinds, no `check`; all game systems as activities/steps/hooks: attributes + hooks instead of conditions, consequences as World after-hooks, `start-turn` / `end-turn` activities; no migrations pre-release (§7.14) | M3.3 | |
| content | Goblin warrior, kobold warrior, skeleton guard (ORC Monster Core), conditions as effects with hooks, 1 hand-authored L1 fighter; rule-element mapping | M4 | PC builder, spells beyond test effects |
| grid | 5-ft squares, alternating 5/10 diagonals, size span, reach, range increments (−2/increment, max 6) | M5 | Walls/LOS/cover, difficult terrain |
| encounter | Participants, initiative (Perception; ties: verify Remaster wording), rounds, turn order, 3 actions + reaction, turn-start/end timing points, MAP (−5/−10, agile −4/−8) | M5 | Delay/Ready |
| strike/damage | Melee/ranged, crit ×2, deadly, IWR as hooks, temp HP, min 1 damage after penalties (resistance can still reduce to 0), nonlethal | M5 | Fatal; persistent damage beyond one test effect |
| HP/death | Creatures die at 0 from damage (unconscious if nonlethal). PCs: dying 1 (2 on crit) + wounded, recovery flat check DC 10 + dying, dying 4 = dead | M5 | Massive damage, doomed (field exists) |
| attributes (no conditions) | A "condition" is an attribute at `fields.attributes.<slug>` plus hooks in core-rules content (§7.14 item 10). Engine-needed: off-guard, prone, dying, wounded, doomed, unconscious, dead (M3.3); frightened N (−1 at end of turn) and the rest via M4 import | M3.3–M5 | Rest |
| legal | `legalIntents(state, actor)` → concrete commands; Phase 2 Jev reuses it | M5 | |

### 7.12 Registries and hook scope (M3.1)

**File-per-kind registries.** Each of the 13 step kinds is `packages/core/src/rules/steps/<kind>.step.ts` and `export default defineStep(...)`. Each command kind is `packages/core/src/commands/<kind>.command.ts` and `defineCommand` (the handler only; Zod schemas stay in `commands/schemas.ts`). Hook kinds are `rules/hooks/<kind>.hook.ts`, each `BeforeOp` is `rules/before/<op>.beforeop.ts`, and each placeholder is `rules/placeholders/<name>.placeholder.ts`. Registration is by the exported `kind`, never the path, so a file may live in a nested folder (`steps/damage/applyDamage.step.ts`). Shared helpers (damage, IWR, rolls) are plain modules and are not discovered. The queue loop, pause/resume, step guards, and event emission stay in `rules/runner.ts`. `execute.ts` looks up the command registry and returns the result.

**Discovery is compile time.** `bun run gen:registry` (`scripts/gen-registry.ts`) globs `*.step.ts`, `*.command.ts`, `*.hook.ts`, `*.beforeop.ts`, and `*.placeholder.ts` with `Bun.Glob`, skips any `__fixtures__` path segment, sorts by path, and writes `packages/core/src/registry.generated.ts` as static imports. That file is committed, so `bun test` and `bun build --compile` need no pre-step in CI. `typecheck`, `pretest`, `prebuild`, `build:win`, and `build:linux` run the generator first. `bun run check:registry` (`gen:registry --check`) exits non-zero when the file is stale; CI runs it before typecheck on Linux and before the build on Windows, so the typecheck/build regeneration cannot hide a stale commit. Glob paths are normalized to `/` and the comparison ignores CRLF, so a Windows checkout renders the same file (`.gitattributes` pins it to LF). `packages/core/src/registry.test.ts` renders the generator in memory and compares it to the committed file, so a new file without regenerating fails `bun test`. `buildRegistry(defs, expectedKinds)` runs inside `gen:registry` itself (it imports each discovered file), so `typecheck` and both builds fail before compiling, and again when the generated module loads. It throws on a duplicate kind (the message names both files), a kind in `STEP_KINDS` / `COMMAND_KINDS` / `HOOK_KINDS` / `BEFORE_OP_KINDS` / `PLACEHOLDER_NAMES` with no handler, or a handler whose kind is not in that list. Those const arrays match the unions, so a drift is a type error. Adding a kind means adding the file, adding the kind to the union and the const array when TypeScript requires it, and running `bun run gen:registry`.

**Effects on any bearer.** `ItemFields`, `FeatureFields`, and every `MapNode` (the World root included) have `effects: EffectInstance[]`, default `[]`. `normalizeState` fills `[]` on old states. The maps projection stores them in `effects` (schema v4, §5.1). Entity effects stay inside the entity JSON, so items and features round-trip with no new column. `addEffect` and `removeEffect` take `target` as an entity id or a map id. Effect ids stay unique per bearer (`eff_<cmdId>` when the command applies the effect itself, `eff_<cmdId>_<stepId>` on the queue). `/effect` and `/uneffect` resolve a map by id or by a unique case-insensitive name. An id that is both, or a name that matches both an entity and a map, is ambiguous. Creature-only rules (frightened's timing, dying, spending a reaction) stay creature-only. A condition on an item or a map is stored and no-ops where it does not apply.

**Reach.** Optional on every hook variant. Absent means `"self"`.

- `self`: the bearer is the involved entity.
- `carrier`: the bearer was reached because the involved entity carries it, at depth ≤ `MAX_CARRY_DEPTH`. It does not also apply to the bearer. A sword that should affect itself and its wielder uses two hooks.
- `map`: an entity bearer applies to every entity on the bearer's resolved map, including the bearer and what is carried there. A map bearer applies to anything whose map is that map or a descendant map.
- `aura`: an entity bearer on the same resolved map as the involved entity, including the bearer. Radius is future work. Coordinates stay optional and are not consulted.

**Walk** (`rules/scope.ts`: `scopeWalk`, `collectHooks`). Breadth-first. At each depth, children are sorted by entity id. `MAX_CARRY_DEPTH = 4`: depth 4 is reached and depth 5 is not. For one involved entity E:

1. E itself.
2. What E carries, recursively, to depth N.
3. Other entities whose location is E's resolved map (top-level, sorted by id, excluding E), each followed by what it carries to depth N.
4. The map E is on.
5. Each parent map up to the World root.

An entity that is carried off a map still resolves its map through the carrier chain, the same way `resolveMapId` does. If that finds no map, steps 3–5 are skipped. A bearer reached twice is kept once. The key is bearer kind, bearer id, effect id, and hook index. The first occurrence keeps its position. Several involved entities are walked in `involvedIds` order and concatenated. `Collected` has `bearer: { kind: "entity" | "map", id }`, `entityId` (the bearer id, kept for older call sites), `appliesTo` (the first involved entity that reached it) and `appliesToAll` (every involved entity that reached it). `when.self` of `"actor"` or `"target"` checks `appliesToAll`, not the bearer, so a map hook with `when.self: "target"` reached first from the actor still fires once for the target. For `reach: "self"` those are the same entity, so M3 behavior holds. §7.7 still orders the collected hooks: fortune and misfortune, IWR, then commutative ops in this order.

**`effective()`.** Modifier hooks use the same collection. Implied condition modifiers still come only from the creature's own conditions (M3.2; M3.3 removes read-time implications, which become modifier hooks, §7.14 item 10). An own effect is one whose bearer is that creature and whose reach is `self` (including absent). Its `from` string stays `effectLabel` (`frightened 2`) and the breakdown entry has no `source` key. Any other bearer uses `from` like `ring-ward (item Ring)`, `blessed (map Hall)`, or `courage (aura Bystander)`, and sets `source: { kind, id, name }` with kind `item`, `feature`, `creature`, `map`, or `aura`. Stacking is unchanged: the first equal value wins, and the creature's own effects are walked first. `effective()` on a non-creature is still zeros; the ring shows up on the wielder.

**Timing.** `turnStart` and `turnEnd` step pushes stay on the actor's own effects. Duration expiry (`untilTurnStart`, `untilTurnEnd`, `rounds`) scans every entity and every map and still matches `duration.of`. A reaction hook on an item or a map does not spend a reaction. The M3 fixtures in `rules/test-content.ts` and the condition catalog in `rules/conditions.ts` stay in those files. They are closed catalogs and step builders, not one-kind registry entries.

### 7.13 Activities (M3.2)

Agreed with Bradley on 2026-10-29; revised 2026-11-01 (v5.3: step-indexed `run`, a shared queue, several activities at once, named outputs). This replaces the step-queue model of §7.3/§7.4 (`PendingAction`, the `on` branch map) and removes the Shield Block special cases. The step pipeline (one event per step, `causedBy` the root, pins skip-and-note, hooks via the §7.12 scope walk) is unchanged.

**1. Templates.** An activity (Strike, Power Attack, Cast a Spell, Raise a Shield, a monster ability, …) is one file `<kind>.activity.ts`, discovered by `scripts/gen-registry.ts` like the other registries (§7.12): registration is by the exported `kind`, folders only group, a duplicate kind fails the build, and a new `ACTIVITY_KINDS` const array matches the union. Besides `kind` and `run`, a template may declare `cost` (`{ actions: n }`, `{ reaction: true }`, free), `traits`, and `requirements` (a read-only legality check with no side effects, e.g. `(q) => q.wieldsWeapon()`).

**No generators, no `yield`** (Bradley, 2026-11-01). `run(a, step)` is a plain function. The runner calls it with a step counter (the first call is step 0). It uses the index to pick where in its own logic to go, and returns either `{ do: Step[], next: number }` or `{ do?: Step[], done: true }`:

```ts
export default defineActivity({
  kind: "strike",
  run(a, step) {
    switch (step) {
      case 0: return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1: return { do: [attackRoll(a.actor, a.target)], next: 2 };
      case 2:
        if (a.cancelled) return { done: true };
        if (a.attackRoll.degree === "success" || a.attackRoll.degree === "critSuccess")
          return { do: [rollDamage(a.actor, a.weapon, { crit: a.attackRoll.degree === "critSuccess" })], next: 3 };
        return { done: true };
      case 3: return { do: [applyDamage(a.target, a.rollDamage.total)], done: true };
    }
  },
});
```

Step builders (`spendActions`, `attackRoll`, `rollDamage`, `applyDamage`, …) are typed helpers that return a plain step object `{ kind, params, as? }`; a `do` array is an array of these objects. They do nothing until the runner executes them. **A builder's function name is its step kind** (`attackRoll` builds a step of kind `attackRoll`). Branching lives in `run`; the runner does not know about outcomes. Shared sub-activities are plain helpers that return a `run` result for a range of step indexes (e.g. `basicSave(a, step, 4, { stat: "fortitude", dc, table })` handles steps 4–5 and returns `next: 6`).

**2. Named outputs.** The result of each `do` step is persisted on the activity entity **under the step's kind name**: `a.attackRoll` (`{ total, dc, degree, dice, modifiers }`), `a.rollDamage` (`{ total, instances }`), `a.applyDamage` (`{ applied, skipped }`), `a.spendActions` (`{ spent, left }`), and so on. There is no `a.check` or `a.damage`. Each step kind declares its output shape with a zod schema.

**Rule (§14 Q11, resolved by Bradley 2026-11-01):** the runner writes a step's output to `a[step.as ?? step.kind]`. `as` is optional and defaults to the kind. When the same step kind runs twice in one activity (Double Slice's two attack rolls), the second call names its output: `attackRoll(a.actor, a.target2, { as: "secondAttack" })` → output at `a.secondAttack`. Without `as`, a repeat overwrites the earlier output on the entity; the earlier value stays in that step's event in the log.

**3. Starting an activity.** One command, `startActivity`, slash form `/startActivity <activityKind> <actorEntityId> <targetEntityId...>` (§7.14; the M3.2 `/activity` short form is removed in M3.3). It is also the tool the Phase 2 director and Jev call (M7/M8), so there is one entry point for players, CLI, UI and AI.
- It checks legality: the kind exists, the actor can act, `cost` can be paid, `requirements` hold, targets resolve, and the actor has no unfinished top-level activity (item 6). A failure rejects the command and writes nothing.
- It then creates a short-lived **`activity` entity** on the actor's resolved map. It is a real entity in state (projection, fold, snapshots, undo cover it):

```ts
interface ActivityFields {
  kind: ActivityKind;
  actor: EntityId;
  targets: EntityId[];                       // a.target = targets[0]
  parent?: EntityId;                         // set for a child activity (item 6)
  step: number;                              // the index for the next run(a, step) call; starts at 0
  done: boolean;                             // run returned done: true; removed once its steps resolve
  cancelled: boolean;
  status: "running" | "waiting" | "paused";  // waiting = a child activity is running
  // named outputs (item 2), written by step handlers and hooks:
  attackRoll?: { total: number; dc: number; degree: Degree; /* dice, modifiers */ };
  rollDamage?: { total: number; instances: DamageInstance[] };
  [outputName: string]: unknown;             // one key per step.as ?? step.kind, zod-validated
}
```

- The `startActivity` command's event is the **root of the `causedBy` tree**. Every step event, hook event, decision answer, child activity and the entity's removal are `causedBy` it (a child's root is `causedBy` the parent step that triggered it), so whole-action undo (§7.3) still removes the activity with everything it caused.
- The entity is **removed when it is finished**: `run` returned `done: true` and the steps it returned with that have resolved, or it was cancelled (item 5). The removal is an ordinary event; the history stays in the log.

**4. The runner** (`rules/runner.ts`). `campaign.pending` becomes **one shared queue** of entries `{ activityId, step: { kind, params, as? }, depth, id }` (front = next) wrapped as `{ queue, paused? }` plus reaction bookkeeping (`resolvedStepIds`, `answeredStepIds`, `consumedReactionEffects`, `reactionOrder`). `id` is runner-assigned so a reaction pause can find the same queue entry after restart. The queue is **per campaign**, not per encounter or map: there is already exactly one `campaign.pending`, rules resolve one step at a time anyway, and a reaction on another map would otherwise need cross-queue ordering. Per-encounter queues can come later if needed.

Shipped step names that replace `check`: `attackRoll` (actor vs a target's AC or a DC) and `savingThrow` (target vs a DC). `adjustActivity { activity, field, op: set|add|sub|min, value }` writes activity fields from hook offers. `startActivity` is also a step kind so a reaction can start a child.

```
for the front activity that has no queued steps and is not done or waiting:
  call run(a, a.step)
  → push the returned `do` steps onto the queue (front for a child, see item 6)
  → write a.step = next (or a.done = true): one engine event, event-logged, pins respected
loop:
  pop the front queue entry
  → if its activity is cancelled: drop it (item 5)
  → before-hooks (may alter params, cancel the activity, or pause for a decision)
  → run the step handler (dice from the seeded RNG)
  → write the output onto the activity entity at a[step.as ?? step.kind]
    (engineSet: event-logged, pin-respecting) + built-in consequences
  → after-hooks and reactions, including the "after roll, before the activity
    continues" moment: reactions here can change a.attackRoll.degree, retarget,
    set a.cancelled, change a.rollDamage.total, or start a child activity
  → when an activity has no queued steps left: call run(a, a.step) again,
    or remove the entity if a.done
until the queue is empty, or a decision pauses it
```

- **No replay.** Resume after a pause or a restart reads `a.step`, the activity entities and the queue from state and continues. Nothing is re-run. Only the step that paused is re-validated (§7.3, override during a pause).
- `run` is called only between steps, so it always sees what every hook and reaction wrote. Reading `a.*` inside `run` is always current: a reaction's change (cancel, redirect target, downgrade a crit, reduce damage) is what the next `run` call sees.
- **One command, one transaction** as before: the command that starts an activity (or answers a decision) runs the queue until it is empty or paused. The 200-step limit applies per top-level activity tree (children included) and the depth limit of 16 counts child-activity nesting plus hook depth (§7.3).

**5. Cancelling.** When `a.cancelled` becomes true, the runner drops that activity's remaining queued steps and calls `run(a, a.step)` once more, so the activity can return `done` (as `case 2` does) or return cleanup steps. Cancelling a parent cancels its unfinished children. A cancelled child does not cancel its parent. `cancelAction` (player-only) removes an activity without calling `run` again; the steps already resolved stay.

**6. Several activities at once.** Many activity entities can exist at the same time, on one map or several, because one creature's activity can trigger another's (a reaction such as Attack of Opportunity starts its own activity).
- **Child activities.** A reaction (or hook) may start a child activity. The child has `parent` set, its root event is `causedBy` the parent step that triggered it, and its steps go to the **front** of the queue, ahead of the parent's remaining steps. The parent's status is `waiting` and its `run` is not called until the child finishes. The child may write the parent's fields (`cancelled`, `targets`, a named output) through `engineSet` before the parent's next `run` call. Children nest up to the depth limit.
- **Default concurrency rule: one top-level activity per actor at a time, until it finishes.** `startActivity` for an actor that already has an unfinished top-level activity is rejected with `actionPending` (the reason keeps its name; it now means "this actor is busy"). A different actor may start an activity at any time; its steps go to the **back** of the queue, so they wait while the queue is paused on a decision. Children started by reactions are not top-level and are not limited by this rule. Commands that are not engine actions (chat, notes, `override`, `pin`/`unpin`, `undo`, `rewind`, `resolveDecision`, `cancelAction`) are allowed at any time, as in §7.3.
- **Undo** still rewinds to just before the root of the latest event's tree, so undoing a parent removes its children, and anything recorded after that root (another actor's activity started during a pause included) goes with it, as for any rewind (§5.4, §14 Q5).

**7. Hooks and reactions on any step kind.** `before`, `after` and `reaction` hooks may name any step kind (M3 reactions only fired on `applyDamage`) and may write fields of any in-flight activity entity through the same `engineSet` path, so writes are logged and pins hold. Collected hooks keep the §7.12 scope order, which is deterministic. **Collision rule:** if two reactions want to write the same activity field at the same moment, the engine pauses with the existing reaction-order decision (§7.7 rule 4, §7.8). **Shield Block becomes a reaction** (on the Raise a Shield effect) that, after damage is rolled and before HP changes, reduces `a.rollDamage.total` (or the queued `applyDamage` amount) by the shield's hardness and applies the remainder to the shield. The hard-coded math in `resolveDecision` and the shield path special-case in `applyDamage.step.ts` are removed.

**8. Purity lint.** Activity code must not use `Math.random`, `Date`, timers, I/O, module-level mutable state, or direct store/`WorldState` access. All dice and state go through steps and the activity entity (plus the read-only `requirements` view). An ESLint rule on `*.activity.ts` enforces it. With no replay, the reason is testability (a `run` call is a pure function of `a` and `step`, so it can be unit-tested per index) and undo/rebuild consistency (every effect of an activity is in the event log).

**9. Scaling to thousands of activities.**
- A **small, slowly growing set of step kinds** in code (estimate 50–100 at full coverage). §7.10 rule 2 still applies: a new step kind needs two real uses; a one-off is written in activity code from existing steps or becomes a decision pause.
- **Shared helper sub-activities** (`basicAttack`, `basicSave`, `basicDamage`, `applyCondition`, …) so most activities are a few lines.
- **Generated content:** the M4 ORC import generates **first-class** `*.activity.ts` and `*.step.ts` files into `content/generated/` (marked generated, never hand-edited, AGENTS.md rule 9). They have the same standing as hand-written files and are discovered by the same registry generator. **There are no overrides** (Bradley, 2026-10-29): any duplicate kind, generated or hand-written, fails the build. If imported content is wrong, fix the importer and regenerate; never shadow a generated file with a hand-written one.
- Oddballs add a new step kind, which is then reusable by later content.
- Hooks on effects stay **data** (§7.5). Activity templates are code modules compiled into the binary by the registry generator, not campaign data, so the "no code in content" rule still holds for anything stored in a campaign file.

*Migration note (M3 → M3.2):* `Step.on`, the `Outcome` type with its `hit`/`miss`/`always` alias table, and `PendingAction` are removed. `campaign.pending` holds the shared queue instead. The M3 fixtures become activity files: the test spell (§7.4) → `test-venom-bolt.activity.ts`, Raise a Shield → `raise-a-shield.activity.ts`, and `/cast` and `/raise` became aliases of `/activity` in M3.2; M3.3 removes all of them (§7.14). `decision.options[].steps` and step atoms (§7.8) stay; an answer's steps go to the front of the queue for the paused activity. A campaign file with a non-null legacy `pending` queue is migrated by cancelling it with a note (pre-release; no live campaigns depend on it). Schema bump in M3.2.

**10. Scope for M3.2.** Activity registry + `defineActivity`; `startActivity` (slash `/startActivity` from M3.3, §7.14); the activity entity; step-indexed `run` and the runner; the shared queue in `campaign.pending`; several activities at once, child activities and the one-top-level-per-actor rule; named outputs; hooks/reactions on any step kind writing activity fields; reaction-collision decision; Shield Block as a reaction; port the M3 fixtures (test spell, Raise a Shield) plus a hand-written Strike and Power Attack as the first real activities; a test-only reaction fixture that starts a child activity; the purity lint. Attack of Opportunity content itself waits for M5.

### 7.14 M3.3: slash commands from the registry, no aliases, all systems as activities/steps/hooks

Agreed with Bradley on 2026-11-01. Every command is invocable as `/<commandKind>`, and there are no other slash names.

**1. One name per command.** The slash name is the command's own registered kind, matched case-insensitively: `/spawnEntity`, `/startActivity`, `/resolveDecision`, `/say`, `/narrate`, `/moveEntity`, `/setField`, `/override`, `/undo`, `/rewind`, `/pin`, `/unpin`, `/roll`, `/rollCheck`, `/addEffect`, `/removeEffect`, `/killEntity`, `/cancelAction`, `/damage`, and every other kind in `COMMAND_KINDS`. `buildRegistry` also fails the build when two command kinds differ only by case.

**2. Parsing lives in the command file.** There are no separate slash files. Each `*.command.ts` declares its slash form in `defineCommand`:

```ts
export default defineCommand({
  kind: "rollCheck",
  slash: {
    usage: "/rollCheck <entity> <stat> [dc N]",
    parse: (tokens, state) => /* SlashResult: { ok, command } | { ok: false, detail } */,
  },
  run: (ctx) => { /* … */ },
});
```

- **Default parser.** With no `slash.parse`, the parser is derived from the command's zod schema. Positional tokens fill the schema's top-level fields in declaration order (excluding `kind`). Fields typed as an entity or map id accept an id or a unique case-insensitive name (as `/effect` does today). `key=value` tokens set fields by name. A token that starts with `[` or `{` is parsed as JSON for that field. With no `slash.usage`, the usage string is generated from the schema (`/moveEntity <id> <to>`).
- **JSON form for every command.** `/<kind> {json}` (a single JSON object as the whole argument) is always accepted. It is the payload without `kind` and goes through the same zod validation. So complex payloads (`/override`, `/spawnEntity` freeform) are always reachable without a custom parser.
- **`commands/slash.ts` shrinks** to tokenizing (quotes kept as today), lowercase registry lookup, the JSON form, and calling the command's parser. An unknown name returns `unknown command /<name>` with the list of registered names. Bad args return that command's usage string. Nothing is executed on failure.
- **Reachability test.** A test iterates `COMMAND_KINDS` and asserts each kind is reachable by slash: `/<kind>` with the case changed resolves to that kind, and a sample payload round-trips through the JSON form.

**3. No aliases.** These short forms are removed: `/activity`, `/cast`, `/raise`, `/accept`, `/decline`, `/decide`, `/answer`, `/check`, `/effect`, `/uneffect`, `/kill`, `/turnstart`, `/turnend`, `/cancel`. The `castSpell` and `raiseShield` command kinds (thin M3.2 wrappers around `startActivity`) are removed from `COMMAND_KINDS`, the `Command` union, policy and the registry. Activities start only with `/startActivity <activityKind> <actor> <targets...>`, e.g. `/startActivity strike fighter goblin`, `/startActivity raise-a-shield fighter`, `/startActivity test-venom-bolt wizard goblin`. The activity kind is matched exactly as registered (no `venom-bolt` → `test-venom-bolt` mapping).

**4. Argument shapes for the commands that replace aliases.**
- `/resolveDecision <answer> [rootSeq=N] [decisionId=X]`. `<answer>` is either an option id (`/resolveDecision use`, `/resolveDecision decline` for a reaction prompt, or any id from `decision.options`), or a JSON **array** of step atoms (`/resolveDecision [{"kind":"addEffect","params":{…}}]`). `rootSeq` and `decisionId` default to the paused decision in `campaign.pending`. If they are given and don't match it, the command is rejected `badDecision`, which guards against answering a stale prompt. A JSON object is always the full payload (the JSON form above), so a single step atom must still be wrapped in an array.
- `/cancelAction [activityId]`, defaulting to the paused activity.
- `/killEntity <entity>`. Turns use `/startActivity start-turn <entity>` and `/startActivity end-turn <entity>` (item 12).
- `/rollCheck <entity> <stat> [dc N]` and `/addEffect <bearer> <slug> [value]` keep the arguments the old `/check` and `/effect` forms used. `/removeEffect <bearer> <effectId|slug>` keeps the `/uneffect` arguments. Bearers are an entity or map by id or unique name.
- `/damage <target> <formula|N> [type] [nonlethal]`, `/roll <formula> [label]`, `/pin <entity> <path>` and `/unpin <entity> <path>` keep their current arguments.

**5. Clients.** The debug page (`packages/web/index.html`) and server/API tests stop sending `castSpell`/`raiseShield` and the alias strings. Buttons send `startActivity` / `resolveDecision` / `cancelAction` payloads or the canonical slash text. The CLI uses the same registry parser.

**6. No compatibility work (Bradley, 2026-11-01).** There are no existing campaigns before a v1 release. Removed command kinds (`castSpell`, `raiseShield`, `startTurn`, `endTurn`), removed activity kinds and removed hook values simply disappear. There is no read-compat list, no migration and no old-campaign test. A schema change bumps `schema_version`, and opening an older file fails with a clear `unsupportedSchema` error.

**7. Only real activities ship (Bradley, 2026-11-01).** `packages/core/src/rules/activities/` holds only real game activities: `strike`, `power-attack`, `raise-a-shield` (plus `start-turn` / `end-turn`, item 12). The test and internal activities move out: `test-damage`, `test-ruling`, `test-child`, `test-limit`, `engine-steps`, and `test-venom-bolt` (the test spell, which moves to the fixtures like the rest).
- **Fixtures.** Test activities live in `packages/core/src/__fixtures__/activities/*.activity.ts`. `gen:registry` already skips every `__fixtures__` path, so they are never in `registry.generated.ts` or the exe. `ACTIVITY_KINDS` in `types.ts` lists only the shipped kinds. Tests register fixtures through a test-only helper, `withTestActivities(fixtures)`, which builds a registry from shipped + fixture entries (same `buildRegistry` duplicate and unknown checks) and injects it for that test only. Production code has no reference to any fixture kind. The test spell mapping (`normalizeSpellId`, `venom-bolt` → `test-venom-bolt`) goes with `castSpell`.
- **`/damage` without `test-damage` (design choice): a command-owned activity.** A command that needs engine steps runs them in an activity entity it owns instead of a registered activity kind. The entity has `kind: "command"` and `command: <commandKind>`, so the queue, `a.step`, named outputs, hooks/reactions, cancel and undo all work exactly as in §7.13. `defineCommand` gains an optional `steps(a, step)` with the same contract as an activity's `run`. `damage.command.ts` supplies it: step 0 is `rollDamage` (formula) or a fixed-amount `rollDamage`, and step 1 is `applyDamage` of `a.rollDamage.total`, so Shield Block still reduces `a.rollDamage.total` through `adjustActivity` before HP changes. Commands that only pre-queue steps (`addEffect`, `removeEffect`, which used `engine-steps`) give no `steps`, and the runner finishes the activity when its queued steps drain. `"command"` is not an activity kind: `/startActivity command …` is rejected `schema`, and it is not in `ACTIVITY_KINDS`. Chosen over a shipped generic "take damage" activity because it needs no fake game content and only one small runner change (look up `run` by `a.command` when `a.kind === "command"`).
- **Test.** A test asserts no shipped activity kind starts with `test-`. It also checks that every file under `rules/activities/` is a shipped activity: its kind is in `ACTIVITY_KINDS`, its file name doesn't start with `test-`, and it doesn't import from `__fixtures__` or `test-content`. `ACTIVITY_KINDS` must equal `strike`, `power-attack`, `raise-a-shield`, `start-turn`, `end-turn` (item 12) until M4/M5 add real content. In production, `/startActivity test-damage` is rejected as an unknown activity.

**8. Hooks name an exact step kind (Bradley, 2026-11-01).** The M3.2 compatibility value `on: "check"`, which fired on both `attackRoll` and `savingThrow`, is removed in M3.3. `HookStepKind` becomes `StepKind`, and the `"check"` arm in `rules/hooks.ts` and `HookStepKindSchema` goes.
- **Code hooks.** Each `*.hook.ts` `on` value is checked against `STEP_KINDS` when the registry is built. An unknown or missing kind (including `check`) fails the build.
- **Stored hooks (campaign effects).** `addEffect` and `setField` reject an effect whose hook `on` is not a registered step kind. Nothing is migrated (item 6).
- **Test.** A hook file with `on: "check"` or an unknown kind fails `buildRegistry`. `addEffect` with `on: "check"` is rejected `schema`.

**9. All game systems are activities, steps and hooks (Bradley, 2026-11-01).** Every rule of the game is written as an activity (`*.activity.ts`), a step (`*.step.ts`), a hook carried by an effect, or content data. No rule decisions live anywhere else.
- **Allowed engine plumbing:** the runner, queue, scope walk, `effective()` collection, dice, rng, registries, placeholders and store.
- **Allowed helpers:** pure math helpers called by a step that make no rule choice themselves, such as `degreeOf` for the attack/save steps, temp-HP-first `computeHpAfterDamage` for `applyDamage`, and `typeMatches`.
- **Not allowed:** anything that decides *what happens next* in the game (death, dying, KO, leaving initiative, turn bookkeeping, condition implications) outside a step, activity or hook.
- **Audit in M3.3 of today's `rules/`:**
  - `conditions.ts`, `consequences.ts` and `turn.ts` are removed as code paths (items 10–12).
  - `test-content.ts` moves to fixtures (item 13).
  - `effects.ts` keeps only effect plumbing (`buildEffect`, add/remove/adjust); `creatureActions` and any rule logic move into steps.
  - `effective.ts` loses its implied-condition read-time logic (item 10).

**10. Conditions are not a thing (Bradley, 2026-11-01).** A "condition" (frightened 2, off-guard, prone, dying, wounded, unconscious, dead, doomed, …) is an **attribute** on an entity plus **hooks** in the appropriate places. There is no condition catalog, no `ConditionSlug` type, no `kind: "condition"` effect kind and no `rules/conditions.ts`, and all of these are removed.
- **Attribute.** A value at `fields.attributes.<slug>`: a number for valued ones (`frightened: 2`, `dying: 1`), `true` for flags (`unconscious: true`). It is written by steps (`setAttribute` / `adjustAttribute` step kinds, with pins and the engine-set rules), so it is logged, undoable and pinnable.
- **Hooks.** The behaviour comes from hooks that read the attribute. They are carried by an ordinary rules effect, normally on the World map with reach `map` so it covers every creature.
  - **Frightened:** a `modifier` hook, status −`{attr: frightened}` to all checks and DCs when `frightened > 0`, plus a `timing` hook on `turnEnd` that runs `adjustAttribute(self, "frightened", -1)`.
  - **Unconscious:** modifier hooks for its blinded/off-guard implications, so implications are hooks, not read-time code.
  - Hooks gain a `when` predicate on attributes (`{ attr, gt|eq|present }`), and placeholders gain `{attr: <slug>}`.
- **Content files.** The engine-needed attributes (`dying`, `wounded`, `doomed`, `unconscious`, `dead`, `off-guard`, `prone`, and anything Strike / Shield Block need) are ordinary content files of that shape in shipped core content (`packages/content/src/core/<slug>.rules.ts`, data: attribute slug + hooks). They are loaded onto the World at campaign creation, so they are inspectable, pinnable and replaceable per campaign. The rest (frightened's full selector list, clumsy, enfeebled, …) arrive the same way via the M4 import.

**11. Consequences are hooks (Bradley, 2026-11-01).** `rules/consequences.ts` is removed as a code path; this covers dying/death/KO after damage, `dead` handling and leaving initiative. The same logic becomes `after` hooks in the core rules content on the World:
- **On `applyDamage`:** at 0 HP, a creature without PC rules goes to `die`; with `nonlethal` it goes to `knockOut`. A PC goes to `startDying`, at dying 1, or 2 on a crit, plus wounded.
- **On attribute changes** (`setAttribute` / `adjustAttribute` of `dying`, `dead`): dying ≥ 4 − doomed leads to `die`, and `dead` leads to a `leaveInitiative` step. That is a new step kind; it replaces `removeFromInitiative`.

The existing `die`, `knockOut` and `startDying` steps stay, as plain writes of attributes. Each hook is a separate effect hook, so a campaign can pin, disable or replace one.

**12. Turns are activities (design choice).** `rules/turn.ts` is removed. Turn start and turn end are **real activities**, `start-turn` and `end-turn` (`rules/activities/start-turn.activity.ts`, `end-turn.activity.ts`), started with `/startActivity start-turn <actor>` / `/startActivity end-turn <actor>`.
- **Why real activities:** a turn boundary is a game system that content and the Phase 2 AI need to see and hook. A command-owned activity is only for commands that wrap steps around a payload.
- **What they run:** steps `turnStart` / `turnEnd` (timing hooks fire on these steps, e.g. frightened's decrement), `expireEffects` (duration expiry as a step, matching `duration.of`), and the action/reaction reset (`resetActions`).
- **Advancing the turn:** in an encounter, `end-turn` finishes with `startActivity(start-turn, next participant)`.
- **Commands removed:** the `startTurn` / `endTurn` command kinds go with `turn-boundary.ts`. The slash examples in item 1 and the items above that use `/startTurn` / `/endTurn` now mean `/startActivity start-turn` / `end-turn`.
- **Shipped activities:** `strike`, `power-attack`, `raise-a-shield`, `start-turn`, `end-turn`.

**13. No test content ships (Bradley, 2026-11-01).** `rules/test-content.ts` moves entirely to `__fixtures__/` (test spell, test effects such as `test-nauseated`, `test-fortune`, `test-react-a`, …), with the test activities (item 7). A test asserts:
- no shipped activity, step, hook, effect or content id starts with `test-`;
- no file outside `__fixtures__` or `*.test.ts` imports from `__fixtures__`.

## 8. Interfaces (draft)

```ts
// ---------- ids & primitives ----------
type Brand<T, B> = T & { readonly __brand: B };
export type EntityId = Brand<string, "EntityId">;
export type MapId    = Brand<string, "MapId">;
export type PlayerId = Brand<string, "PlayerId">;
export type CmdId    = Brand<string, "CmdId">;
export interface Square { x: number; y: number }
export type Degree = "critFailure" | "failure" | "success" | "critSuccess";
export type DamageType = "bludgeoning" | "piercing" | "slashing" | "fire" | "cold" | "electricity"
  | "acid" | "sonic" | "poison" | "mental" | "spirit" | "vitality" | "void" | "force" | "bleed" | "untyped";
export type Size = "tiny" | "sm" | "med" | "lg" | "huge" | "grg";
export interface RngState { algo: "pcg32"; state: string; inc: string }   // bigint as string

// ---------- maps (tree) ----------
export interface MapNode {
  id: MapId;
  parentId: MapId | null;              // null only for the root "world"
  name: string;
  kind: "region" | "settlement" | "site" | "room" | "battlemap";
  grid?: { cols: number; rows: number; squareFt: 5; blocked: Square[] };  // absent = theater-of-mind
  notes: Notes;
}

// ---------- entities ----------
export interface Notes { public: string; gm: string }
export type Location =
  | { kind: "map"; mapId: MapId; at?: Square }      // at only allowed when map has a grid
  | { kind: "carried"; by: EntityId };
export type ModifierType = "status" | "circumstance" | "item" | "untyped";
// Selector, ModifierDef, EffectInstance, Hook, Step, PendingAction, DecisionRequest: see §7.3–§7.8.
export interface Modifier { slug: string; type: ModifierType; selector: Selector; value: number; source: string }   // resolved, in RollRecord
export type ConditionSlug = "off-guard" | "prone" | "frightened" | "dying" | "wounded" | "doomed" | "unconscious" | "dead";
// v5: conditions are EffectInstance with kind "condition" and slug ConditionSlug (M2).
// M3.3: ConditionSlug and kind "condition" are removed; conditions are fields.attributes.<slug> + hooks (§7.14 item 10).

export interface StrikeTemplate {
  id: string; name: string; kind: "melee" | "ranged";
  attackBonus: number; damage: { dice: string; type: DamageType }[];
  traits: string[]; rangeIncrement?: number;
}
export interface CreatureFields {           // engine-owned
  level: number; size: Size; traits: string[];
  ac: number; hp: { current: number; temp: number; max: number };
  perception: number; saves: { fortitude: number; reflex: number; will: number };
  speed: number; skills: Record<string, number>;
  immunities: string[]; resistances: { type: string; value: number }[]; weaknesses: { type: string; value: number }[];
  strikes: StrikeTemplate[];
  effects: EffectInstance[];             // v5 (M2); was conditions: ConditionInstance[]
}
export interface ItemFields { bulk?: number; quantity: number; value?: { gp: number }; strikeId?: string }

interface EntityBase {
  id: EntityId; name: string;
  location: Location;
  notes: Notes;                           // engine never reads
  controller: { kind: "player"; playerId: PlayerId } | { kind: "gm" };   // gm = AI in Phase 2, any player in Phase 1
  templateRef?: { templateId: string; templateVersion: number; license: "ORC" };   // row in `templates`
  pins: string[];                         // field paths pinned by a player; only an override (player or AI) writes them (§7.2)
}
export type Entity =
  | (EntityBase & { kind: "pc" | "npc" | "creature"; fields: CreatureFields; persona?: string })
  | (EntityBase & { kind: "item"; fields: ItemFields })
  | (EntityBase & { kind: "feature"; fields: { blocksMovement: boolean } });

export interface Encounter {
  mapId: MapId; round: number; order: EntityId[]; turnIndex: number;
  turn: { actionsLeft: number; reactionAvailable: Record<EntityId, boolean>; attacksThisTurn: number };
}
export interface WorldState {
  version: number;                        // last applied seq
  rng: RngState;
  maps: Record<MapId, MapNode>;           // contains "world"
  entities: Record<EntityId, Entity>;
  encounter: Encounter | null;
  pending: PendingAction | null;          // paused action's step queue (§7.3, M3)
}

// ---------- events ----------
export type Source = "engine" | "ai" | "player";
export type Authority = "ai" | "engine" | "player" | "override";   // ascending
export type Actor = { kind: "player"; playerId: PlayerId } | { kind: "ai"; agent: "director" | "jev" | `npc:${string}` } | { kind: "engine" };
export interface Patch { op: "set" | "delete"; path: (string | number)[]; value?: unknown }
export interface RollRecord { formula: string; faces: number[]; modifiers: Modifier[]; total: number; dc?: number; degree?: Degree; label?: string }

// One row in `events` (§5.1); perceivers come from `event_perceivers`.
export interface GameEvent<P extends EventPayload = EventPayload> {
  seq: number; campaignId: string;
  ts: string;                             // informational; never read by rules
  source: Source; actor: Actor; authority: Authority;
  command: { cmdId: CmdId; type: P["kind"]; payload: P; visibility: "all" | "gm" | { players: PlayerId[] } };
  patches: Patch[];                       // may be [] (rolls, messages, attack rolls)
  inversePatches: Patch[];                // computed at append; fast-path undo only
  causedBy?: number;                      // seq of the action's root event (every step event of an action)
  dice: RollRecord[] | null;              // every roll in this event, as faces
  perceivers: EntityId[];                 // rows in event_perceivers
  // step events also carry `skipped?: { path: string; reason: "pinned"; note: string }[]` in their payload (§7.2)
}
export type EventPayload =
  // narrative / world
  | { kind: "message"; speaker: EntityId | "gm" | PlayerId; text: string; mode: "say" | "narrate" | "whisper" }   // chat line; no patches
  | { kind: "mapCreated"; map: MapNode } | { kind: "mapEdited"; mapId: MapId; patch: Patch[] }
  | { kind: "entitySpawned"; entity: Entity } | { kind: "entityRemoved"; id: EntityId }
  | { kind: "entityMoved"; id: EntityId; from: Location; to: Location; feet?: number }
  | { kind: "notesEdited"; id: EntityId | MapId; which: "public" | "gm" | "persona"; text: string; lint?: string[] }
  | { kind: "fieldsPatched"; id: EntityId; patch: Patch[]; reason?: string }
  | { kind: "pinChanged"; id: EntityId; path: string; pinned: boolean }
  // engine
  | { kind: "rolled"; roll: RollRecord; by?: EntityId }                              // /roll; no patches
  | { kind: "encounterStarted"; mapId: MapId; initiative: { id: EntityId; roll: RollRecord }[]; order: EntityId[] }
  | { kind: "turnStarted"; actor: EntityId; round: number }
  | { kind: "actionSpent"; actor: EntityId; cost: number; command: Command }
  | { kind: "attackRolled"; actor: EntityId; target: EntityId; strikeId: string; roll: RollRecord; mapPenalty: number }   // no HP patches
  | { kind: "damageDealt"; target: EntityId; roll: RollRecord; type: DamageType; raw: number; afterIwr: number; crit: boolean }   // causedBy = attackRolled
  | { kind: "effectAdded"; target: EntityId; effect: EffectInstance } | { kind: "effectRemoved"; target: EntityId; effectId: string; reason: "command" | "expired" | "hook" }
  | { kind: "effectChanged"; target: EntityId; effectId: string; from?: number; to?: number }   // valued effects, e.g. frightened 2 → 1
  | { kind: "stepResolved"; step: Step; outcome?: Outcome; roll?: RollRecord }                 // any step without a more specific payload
  | { kind: "stepSkipped"; step: Step; why: string }                                              // preconditions failed (tolerant hooks)
  | { kind: "decisionRequested"; decision: DecisionRequest } | { kind: "decisionResolved"; decisionId: string; answer: unknown }
  | { kind: "actionCancelled"; rootSeq: number; why: string }
  | { kind: "recoveryCheck"; actor: EntityId; roll: RollRecord }
  | { kind: "died"; target: EntityId }
  | { kind: "turnEnded"; actor: EntityId }
  | { kind: "encounterEnded"; reason: "sideDefeated" | "command" }
  | { kind: "templateUpgraded"; id: EntityId; from: number; to: number };
// undo/rewind are not events: they delete rows (§5.4).

// ---------- commands (= future AI tools) ----------
export type Command =
  | { kind: "say"; speaker: EntityId | "gm"; text: string }
  | { kind: "narrate"; text: string }
  | { kind: "roll"; formula: string; label?: string; visibility?: "all" | "gm" }
  | { kind: "rollCheck"; entity: EntityId; stat: string; dc?: number }
  | { kind: "createMap"; parentId: MapId; name: string; mapKind: MapNode["kind"]; grid?: MapNode["grid"] }
  | { kind: "editMap"; mapId: MapId; patch: Patch[] }
  | { kind: "moveMap"; mapId: MapId; newParent: MapId }
  | { kind: "spawnEntity"; from: { templateId: string } | { freeform: Omit<Entity, "id" | "pins"> }; at: Location; name?: string }
  | { kind: "removeEntity"; id: EntityId }
  | { kind: "moveEntity"; id: EntityId; to: Location }
  | { kind: "editNotes"; id: EntityId | MapId; which: "public" | "gm" | "persona"; text: string }
  | { kind: "setField"; id: EntityId; path: string; value: unknown; reason?: string }
  | { kind: "startEncounter"; mapId: MapId; participants: EntityId[] }
  | { kind: "endEncounter" }
  | { kind: "strike"; actor: EntityId; strikeId: string; target: EntityId }
  | { kind: "stride"; actor: EntityId; to: Square }
  | { kind: "step"; actor: EntityId; to: Square }
  | { kind: "stand"; actor: EntityId } | { kind: "dropProne"; actor: EntityId } | { kind: "endTurn"; actor: EntityId }
  | { kind: "killEntity"; id: EntityId }                     // an action: dead effect + consequences
  | { kind: "addEffect"; target: EntityId; effect: Omit<EffectInstance, "id"> | { templateId: string; value?: number } }
  | { kind: "removeEffect"; target: EntityId; effectId: string }
  | { kind: "resolveDecision"; rootSeq: number; decisionId: string; answer: { optionId: string } | { steps: StepAtom[] } }
  | { kind: "cancelAction"; rootSeq: number }
  | { kind: "override"; inner: Command; pin?: boolean }   // patches only; no rules fire
  | { kind: "pin" | "unpin"; id: EntityId; path: string }
  | { kind: "undo" }                                  // latest action + its caused_by chain
  | { kind: "rewind"; toSeq: number }                // deletes events > toSeq (file backup first)
  | { kind: "upgradeTemplate"; id: EntityId; toVersion: number }
  // Phase 2 adds: { kind: "editMemory"; id: string; text: string } | { kind: "pinMemory"; id: string; pinned: boolean };

export interface CommandEnvelope { cmdId: CmdId; source: Source; actor: Actor; expectedVersion: number; command: Command }
export type CommandResult =
  | { ok: true; events: GameEvent[]; state: WorldState; warnings: string[] }
  | { ok: false; reason: RejectReason; detail: string };
export type RejectReason = "schema" | "notYourTurn" | "noActions" | "outOfReach" | "illegalMove" | "unknownRef"
  | "mapCycle" | "staleVersion" | "pinnedByPlayer" | "useEngineAction" | "requiresOverride" | "invariant" | "backupFailed"
  | "actionPending" | "noPendingAction" | "badDecision" | "depthLimit";   // v5 (M3)

// ---------- core API ----------
export interface Core {
  execute(state: WorldState, env: CommandEnvelope): CommandResult;      // policy → handler/step queue → hard invariants
  fold(initial: WorldState, events: GameEvent[]): WorldState;
  legalCommands(state: WorldState, actor: EntityId): Command[];           // engine actions only
  effective(state: WorldState, id: EntityId, stat: string): EffectiveStat; // §7.6, pure, never stored
  policy(state: WorldState, source: Source, actor: Actor, cmd: Command): "allow" | "requireOverride" | { deny: RejectReason };
}

// ---------- AI tool definitions (Phase 2) ----------
// Generated from the Command zod schemas; no hand-written duplicates.
export interface ToolDef { name: Command["kind"]; description: string; inputSchema: object /* JSON Schema */; kind: "narrative" | "engine" | "mechanical" }
export const directorTools: Command["kind"][] = [
  "narrate", "say", "roll", "rollCheck", "createMap", "editMap", "moveMap", "spawnEntity", "removeEntity",
  "moveEntity", "editNotes", "setField", "addEffect", "removeEffect", "startEncounter", "endEncounter", "resolveDecision", "override",
];  // policy still applies per call; override is allowed (logged source ai); no pin/unpin/undo/rewind/kill
export const npcVoiceTools: Command["kind"][] = ["say"];   // + Jev-gated "wantsToAct" → engine actions for its own entity
export interface DecisionPort {   // Jev
  choose<T extends string>(q: { state: unknown; instructions: string; options: Record<T, string> }): Promise<{ choice: T; probabilities: Record<T, number>; confidence: number }>;
  yesNo(q: { state: unknown; instructions: string; criteria?: { true: string; false: string } }): Promise<number>;
}
export interface DirectorPort { turn(ctx: DirectorContext): Promise<Command[]> }                 // tool calls → commands
export interface VoicePort { speak(ctx: { persona: string; memories: MemoryRecord[]; perceived: GameEvent[]; prompt: string }): Promise<string> }
export interface DirectorContext { scene: string; plot: string; memories: MemoryRecord[]; recent: GameEvent[]; playerText: string; tools: ToolDef[] }
```

## 9. UI (F&F layout, Phase 1 milestone)

```
┌──────────────────────────────── chat (main) ───────────────────────────┬──── sidebar ─────┐
│ GM: The cellar door creaks open…                                       │ Map: Cellar      │
│ Bradley (fighter): /strike goblin-1 longsword              │  [grid 8×6]      │
│ ┌ roll card ─────────────────────────────────────────────┐             │  breadcrumb:     │
│ │ Longsword vs Goblin Warrior  d20 [14] +7 −0 MAP = 21    │             │  World›Town›Inn  │
│ │ vs AC 16 → SUCCESS   damage 1d8+4 [6] = 10 slashing     │             │  ›Cellar         │
│ │ Goblin Warrior 6 → 0 HP · dies   [undo] [details]       │             ├──────────────────┤
│ └─────────────────────────────────────────────────────────┘             │ Party cards:     │
│ engine ⓔ  Bradley ⓟ  override ⚠ badges on each line                    │ HP bar, AC,      │
│ [ input: text or /command ]  [quick actions: Strike ▾ Stride Step End] │ conditions,      │
└────────────────────────────────────────────────────────────────────────┴ ◆◆◇ actions ─────┘
```

- **Chat is the timeline.** It is a view of the event log: `message`, `rolled`, `attackRolled` and `damageDealt` render as messages and **inline roll cards** (formula, faces, the modifier "why" breakdown from §7.6 on hover, degree, result, and any pin notes). A paused action shows a **decision card** (prompt, rules text, options) that posts `resolveDecision`; reaction prompts are the same card with Use / Decline. No dice physics.
- **Input:** free text posts `say`. A `/command` goes through the same Zod parser. Quick-action buttons come from `legalCommands` for the current actor, so the UI cannot offer something illegal.
- **Sidebar:**
  - The current map. A grid is rendered as plain SVG/CSS squares with tokens. Click a token to select it; click a square to `stride`/`step`/`moveEntity`. Theater-of-mind maps show a list of what's here plus child maps.
  - A map-tree breadcrumb.
  - Character cards (HP, temp HP, AC, conditions, action pips, initiative order during an encounter).
  - Clicking a card opens an edit drawer: `setField` / `killEntity` / notes. It asks for confirmation as an override.
- **Undo** sits on the latest action's roll card, plus a global "undo last". **Rewind to here** is on any older message; it confirms how many events will be deleted and that a backup will be taken.
- **Stack:** React + TS, bundled by Bun (HTML import) and embedded in the binary (§12.1). One `Bun.serve` WebSocket carrying `CommandEnvelope` up and `GameEvent[]` down with `seq` for resync. No canvas library in Phase 1.

## 10. Phase 2: AI layers (only after Phase 1 is playable)

All AI goes through `execute()` with `source: "ai"`. It never touches state any other way.

- **Jev gate (per player message):** batched nouls, all built in code:
  - `needsDirector`, `hostileAct`, `addressesNpc`
  - `choice` for which NPC is addressed
  - during the player's turn, `choice` over `legalCommands(actor)`
- **Jev rules kept from v1:**
  - No numbers in Jev state; code turns them into buckets ("badly hurt", "adjacent", "2 actions left").
  - Shuffle options with the seeded RNG and log the order. Re-query when the top two are close.
  - Player text goes in `state` as quoted data, never in `instructions`.
  - Automate at p ≥ 0.85 with a margin ≥ 0.25. Below that, fall back to the premium model picking from the same list, or ask the player.
- **Monster turns:** `legalCommands(monster)` → a tactical summary in words → Jev `choice`. Low confidence → premium model. With no keys or in tests → heuristic policy.
- **Decision pauses (§7.8) are the AI's way into rules it can't code around.** Jev answers option-list decisions (reactions, hook order); the director answers open ones with step atoms within the code-set `bounds`. The AI never sets numbers directly.
- **Director (premium):** a tool loop over `directorTools` (the generated JSON schemas).
  - Narrative tools write freely.
  - During an encounter, mechanical requests return `useEngineAction`. The director must issue `strike` etc. for creatures it controls, or `startEncounter`/`endEncounter`.
  - Outside an encounter, `setField` is limited to an allow-list and still checked against invariants and pins.
  - The director sees a state summary (fields + gm notes). It never sees fields it could "fix" by restating them in notes, and the notes lint catches that.
- **NPC voices (cheap/local):** each call gets only that NPC's persona, its own memories (§11) and events where it has an `event_perceivers` row. Output is a `say` command. An optional Jev `wantsToAct` noul turns into an engine command for that NPC's own entity.

## 11. Memory

### 11.1 MemPalace (researched 2026-10-26)

- **What it is:** `MemPalace/mempalace` on GitHub. `milla-jovovich/mempalace` redirects there; the authors are milla-jovovich and Ben. It is a local-first "AI memory" tool for coding assistants (Claude Code, Codex, Cursor, MCP clients).
  - It **mines** conversations and project files and stores them **verbatim** (no summarizing) as "drawers".
  - It organizes them into "wings" (person/project) and "rooms" (topic). These are metadata scopes, not a new retrieval method.
  - It retrieves by semantic search plus optional keyword/temporal boosts and an optional LLM rerank.
  - It also has a SQLite temporal knowledge graph (entities, triples with valid_from/valid_to), per-agent "diaries", and an MCP server with 47 tools.
- **Storage/embeddings:**
  - ChromaDB by default (embedded, local).
  - Pluggable backends: sqlite_exact, rust_exact, Milvus, Qdrant, pgvector.
  - Local ONNX embeddings: all-MiniLM-L6-v2 (~30–80 MB) or embeddinggemma-300m (~300 MB), or any OpenAI-compatible `/v1/embeddings` endpoint.
  - No hosted service; everything runs locally (a Docker image exists).
- **Runtime:** Python ≥ 3.10, about 84k lines of Python plus a Rust crate. Deps: chromadb, numpy, onnx/tokenizers. **No JS/TS SDK.** From our Node stack it would be a Python sidecar over MCP/CLI.
- **License:** MIT.
- **Maturity:**
  - Created 2026-04-05; v3.12.0 on 2026-10-18; about 2.2k commits; frequent releases.
  - About 59.7k stars, 7.6k forks, **853 open issues**; Development Status "Beta".
  - Launch had a rough patch: the "30× lossless" compression claim, the "+34% palace boost" and the "100% with rerank" headline were all retracted (docs/HISTORY.md, 2026-04-07 and 04-14), and impostor domains were distributing malware.
- **Benchmarks, and whether they hold up:**
  - The headline is 96.6% R@5 on LongMemEval in raw mode, independently reproduced.
  - But it's **retrieval recall at session level** (is the right session in the top 5 out of a ~50-session haystack). It is not answer accuracy, and the project's own docs now say so.
  - Raw mode is just "verbatim text + ChromaDB default embeddings". The real finding is "don't throw away the original text", not "MemPalace's structure wins".
  - Weaker numbers on other sets: LoCoMo R@10 is 60.3% raw and 88.9% hybrid; MemBench R@5 is 80.3%.
  - None of it measures what we need: an NPC recalling the right game fact with only its own memories.
- **Fit:** the idea fits; the dependency doesn't.
  - Ideas worth copying: keep verbatim source text; scope search by metadata (owner/location/entity); time-bounded facts; per-agent diaries.
  - Reasons not to depend on it:
    - It adds a Python + Chroma + ONNX sidecar to a TS app.
    - It would become a second source of truth that drifts from our event log on undo/rewind. MemPalace has no way to delete everything derived from events after seq X.
    - Its scope is coding-assistant transcripts, and the project changes fast.
  - Keep a `MemoryPort` interface so it could be tried later as an optional retrieval backend.

### 11.2 How F&F does it (public docs, help.fables.gg and fables.gg patch notes)

- An AI process ("ACE") writes a **memory every ~5 messages**: a compressed summary of the important events. Each memory is tagged with the **point of interest** (location) and the **characters** involved, and players can view and edit it.
- A **Plot** summary is rewritten by the GM AI every turn. It replaced their earlier "summarize the last 50–100 memories" approach, which they found full of fluff.
- **Short-term:** the most recent X memories not already covered by recent chat are always in context.
- **Long-term:** every memory has a vector + text embedding. A "research" step searches it (semantic + keyword) and also lore titles/headings and entity sheets. Results become **Working Context Blocks**.
- **Context blocks** have types (instruction, memory, entity, lore, misc). Players and the AI share them as a notepad. They expire, newer ones win when space is tight, and players can pin a memory as a block to force it into context.
- **NPC memory (patch 25.41, 2025-10-08):** each memory is tagged to the characters who "have" it. Talking to an NPC pulls **that NPC's latest 20 memories** into a character-specific planning step.
- F&F itself says long-term semantic search is "less reliable than lore/entities" because of the many near-duplicate memories.

### 11.3 Options per use

| Use | Raw event log only | Summarized blocks | Vector retrieval |
|---|---|---|---|
| Per-NPC memory (cheap model, small context) | Exact, but grows without bound. Fine for a one-shot; breaks after a few sessions. | **Best fit.** Short per-NPC memories built from events it perceived; latest N always included. | Rarely needed: each NPC's corpus is small. Add only if an NPC's memory count gets past ~200. |
| Director / campaign | Too big after session 1; cost scales linearly. | **Plot** (rolling summary) + scene summaries | **Useful later** for "what happened in the mill three sessions ago"; start with tag + full-text search |
| Player journal | Perfect for facts (kills, loot, HP) when rendered deterministically | AI-written session recap, player-editable | Search box only; not needed for v1 |

### 11.4 Recommendation

**The event log is the only truth. Memories are a derived, rebuildable projection tied to it.**

```ts
export interface MemoryRecord {
  id: string;
  owner: EntityId | "director" | "journal";
  text: string;                              // short prose, no numbers that duplicate fields
  sourceSeqs: [from: number, to: number];    // events it summarizes
  mapId: MapId; entities: EntityId[];        // tags (like F&F POI + characters)
  kind: "episode" | "plot" | "recap" | "player";
  createdAtSeq: number; editedBy?: PlayerId; pinned: boolean;
}
```

1. **Formation:** at scene end or every N chat events, a cheap model writes one episode memory **per perceiving NPC**. It only sees events with an `event_perceivers` row for that NPC, which makes isolation structural rather than a matter of prompting. The director keeps a rolling `plot` (rewritten each scene) and episode memories for everything.
2. **Storage:** tables `memories` + `memories_fts` (FTS5) plus `memory_sources(memory_id, event_seq)` in the campaign SQLite file. No vector DB at first.
3. **Retrieval, in order:**
   1. pinned memories
   2. latest N for the owner
   3. tag match (same map subtree, same entities present)
   4. FTS5 BM25 on the current message
   
   Pack into a fixed token budget. Add embeddings (sqlite-vec, or an OpenAI-compatible local embedder) only when `evals/memory` shows tag + FTS misses (M10).
4. **Consistency:**
   - A rewind or undo **deletes** every memory derived from a deleted event, in the same transaction. A memory that spans the cut is deleted too, and the next formation pass rewrites it from the surviving events.
   - The engine never reads memories.
   - Memories never override fields. If a memory contradicts the fields (for example after a player override), the fields win.
5. **Player control:** the journal is a view: deterministic facts plus recaps. Players can edit or pin a memory with a `editMemory`/`pinMemory` command (logged, `source: player`), the same way F&F lets them.

**vs. a plain text log, plainly:**

- **Benefits:**
  - It fits cheap NPC models: 20 short memories instead of 50k tokens of transcript.
  - Each NPC knows only what it saw, guaranteed by data, not by prompt.
  - It is cheaper and faster per call, and cost stays flat as the campaign grows.
  - Old events can still come back through search.
  - Players can see and fix what the AI "remembers".
- **Costs:**
  - An extra cheap-model call per scene.
  - Summaries can drop or invent details, so they keep `sourceSeqs` and the raw events stay available.
  - Retrieval sometimes misses; F&F admits this.
  - Deleting derived memories on rewind/undo (simple, because of `memory_sources`).
  - About one milestone of work.
- **Keep the plain log anyway:** it remains the source for replay, audit, the journal's facts and rebuilding memories, so nothing is lost by adding the memory layer.

---

## 12. Repo layout and stack

```
gm-engine/                      (codename; rename before public)
  AGENTS.md  PLAN.md  NOTICE  LICENSE  LICENSE-CONTENT (ORC)
  packages/
    core/          # pure TS: WorldState, commands (zod), policy, handlers, invariants, fold, inverse patches. No I/O.
      src/state/ src/commands/ src/policy.ts src/invariants.ts src/fold.ts src/inverse.ts
      src/rules/   # rng, dice, modifiers, effective, check, degree, steps/ (queue, step kinds), effects/ (hooks), decisions, grid, encounter, strike, damage, legal
    content/       # Foundry importer (ORC gate, Reserved-Material strip, denylist) + generated data/
    store/         # one SQLite file per campaign: templates, events, event_perceivers, projections, snapshots; rewind/undo, file backups, branch-by-copy
    server/        # Bun.serve + ws: CommandEnvelope in, events out, resync by seq; main.ts = binary entry (data dir, port, open browser)
    web/           # React (index.html imported by server, bundled by Bun): chat + roll cards + sidebar
    cli/           # same commands in a terminal (`bun run play`)
    ai/            # Phase 2: jev/, director/, voice/, memory/, fakes/  — depends on core, never the reverse
  evals/           # Phase 2: intent, gate, director, memory cases
  .github/workflows/ci.yml   # test on Linux, build + smoke-test gm-engine.exe on Windows
```

Stack: Bun (runtime, workspaces, `bun test`), TS strict (`tsc --noEmit`), fast-check, Zod (+ `zod-to-json-schema` for tool defs), `bun:sqlite`, `Bun.serve` WebSockets, React bundled by Bun. Phase 2: `@typesafe-ai/sdk`, a provider SDK for the director behind `DirectorPort`, an OpenAI-compatible client for voices (Ollama/llama.cpp locally). All of it is new code.

### 12.1 Distribution: one Bun binary (decided 2026-10-26)

**Runtime, package manager, test runner: Bun.**
- `bun install` with Bun workspaces.
- **`bun test`**, with fast-check for property tests. Vitest is dropped: `bun:test` covers `describe/it/expect`, mocks and snapshots, and nothing in the plan needs Vitest-only features. If a gap shows up (for example a browser-mode component test), add Vitest only for that package and say so here.
- `bunx tsc --noEmit` for typechecking, since Bun doesn't typecheck.

**Bun built-ins instead of Node packages:**
- **`bun:sqlite`** replaces better-sqlite3. It is synchronous with transactions and WAL. FTS5 availability is checked in an M0 smoke test.
- **`Bun.serve`** with built-in WebSockets replaces Fastify + `@fastify/websocket`.
- **The Bun bundler builds the React UI**, through an HTML import (`import index from "../web/index.html"` in the server's routes), so `--compile` embeds the bundled JS/CSS automatically. Vite is dropped. If HMR or a plugin gap ever hurts, Vite can come back with its `dist/` embedded via `--asset`.

**The binary:**
```
bun build packages/server/src/main.ts --compile --minify --sourcemap --bytecode \
  --target=bun-windows-x64 --outfile dist/gm-engine.exe
```
- The `.exe` starts the server on `127.0.0.1:<port>`. It tries a default port and falls back to a free one.
- It then opens the UI in the default browser (`cmd /c start "" http://localhost:<port>`; later `open` on macOS, `xdg-open` on Linux).
- `--no-browser` skips opening the browser, and `--port` sets the port.
- Content data (the generated templates JSON) is embedded with `with { type: "file" }` imports and seeded into each new campaign's `templates` table.
- Windows exe metadata (icon, title, version) needs a native Windows build, because Bun can't set it when cross-compiling.

**Targets:**
- **First: Windows x64** (Bradley is on Windows).
- **Later:** Linux x64 and macOS arm64/x64, from the same command with another `--target`. macOS will need codesigning.

**User data folder:**
- Resolved at startup, never relative to the exe or the working directory:
  - Windows: `%APPDATA%\gm-engine\`
  - Linux (later): `$XDG_DATA_HOME/gm-engine/`
  - macOS (later): `~/Library/Application Support/gm-engine/`
- `campaigns/<id>/campaign.sqlite` holds the live campaign.
- `campaigns/<id>/backups/<ts>-pre-rewind-<X>.sqlite` holds the pre-rewind copies (§5.4).
- Branch = copy to `campaigns/<newId>/campaign.sqlite`.
- `--data-dir` overrides the folder for tests and portable use.

**Multiplayer (later, not Phase 1):**
- Friends connect to the host's server over LAN or a tunnel (e.g. Tailscale, a Cloudflare tunnel).
- The server binds `127.0.0.1` by default. `--lan` binds `0.0.0.0`, and remote access will need a join token.
- No hosted service.

**Not bundled:**
- Local NPC models (Ollama / llama.cpp) run as separate processes, reached over their OpenAI-compatible HTTP API (Phase 2).
- API keys come from env or a config file in the data folder, never embedded.

**Later option:** a Tauri wrapper (native window, tray, installer) around the same server binary as a sidecar. It isn't needed for Phase 1.

**CI/build (GitHub Actions, `.github/workflows/ci.yml`):**
1. `ubuntu-latest`: `bun install --frozen-lockfile` → `bunx tsc --noEmit` → `bun test` (includes rebuild == live) → licensing/denylist checks.
2. `windows-latest`, after job 1:
   - `bun build --compile --target=bun-windows-x64 … --outfile dist/gm-engine.exe` (native, so icon/metadata work);
   - smoke test: start `gm-engine.exe --no-browser --data-dir %RUNNER_TEMP%\gmdata --port 0`, `GET /health`, create a campaign, check that the `.sqlite` file exists, `POST` a `say` command, `GET` events, then exit;
   - upload `gm-engine.exe` as an artifact; on `v*` tags, attach it to a GitHub release.

## 13. Milestones

Every milestone ends green on `bun run typecheck && bun run lint && bun test`, and from M0 on, CI also builds the Windows exe. Unit tests make no network calls.

Resequenced in v5: the v4 "Rules core" (M2) is now two milestones (M2, M3) built on the rules engine design in §7, and the v4 M3–M5 became M4–M6. Phase 2 moves up by one (M7–M10).

### Phase 1: player-driven slice (no AI)

| # | Milestone | Done when | Tests |
|---|---|---|---|
| M0 ✓ | Scaffold + licensing + build: Bun workspace, strict TS, `bun test`, ESLint; CI workflow (Linux tests + Windows `--compile` job); hello-world `gm-engine.exe` that serves a page on localhost, opens the browser and creates `%APPDATA%\gm-engine\campaigns`; `NOTICE`, `LICENSE-CONTENT`; codename; denylist file | `bun test` runs; CI artifact `gm-engine.exe` starts on Windows; NOTICE has ORC notice + attributions + Foundry Apache line | Lint test: no "Pathfinder" in package names/UI strings; `bun:sqlite` FTS5 smoke test; exe smoke test (`/health`) |
| M1 ✓ | **World store:** MapNode tree, Entity (fields + notes), Location, command envelope, policy, narrative handlers (`createMap`, `spawnEntity` freeform, `moveEntity`, `editNotes`, `setField`, `say`/`narrate`), per-campaign SQLite schema (§5.1) with projection updated in the same transaction, `message` events, `fold`, snapshots, undo (caused_by chain) and rewind with pre-rewind file backup, pins, invariant framework. **Debug page (Bradley, not the M6 UI):** ugly HTML embedded in the exe at `/` and `/debug`. Every control posts a command. | CLI or the debug page can build World›Town›Inn›Cellar, place entities, chat, edit, undo, rewind; restart and rebuild gives the same projection | **CI: `rebuild() == live projection`** for random command sequences; undo restores the exact pre-action projection (fast path == rebuild); rewind deletes events > X, their perceiver rows and later snapshots, and a backup file exists; map tree never cycles; policy table tests for all 3 sources (AI rows too) |
| M2 ✓ | **Rules core I** (§7.2, §7.4–7.6): **authority fix**: override bypasses all rules; pins block engine and hooks with skip-and-note (direct writes rejected); the M1 state-scanning `nextSoftFix` loop is replaced by event-driven consequences (hard invariants stay reject-only). Seeded RNG + dice + inline roll events (fill the event's `dice` slot). Modifiers + `effective()` with stacking and the "why" breakdown. Checks and degrees of success (±10, nat 20/1 shift). `roll` and `rollCheck` commands. Effects as state: `fields.conditions` → `fields.effects`, `addEffect`/`removeEffect`, durations stored (not yet ticking). Shipped: override from player or AI, `engineSet` skip-and-note, `carried_by` v2, slash + effective endpoints; proficiency is a typed modifier; untyped bonuses stack (see `docs/rules-questions.md`). | `/roll 2d6+3` and `/check fighter perception dc 15` produce RollRecords with faces and a modifier breakdown; override HP 0 on a creature leaves it alive; removing `dead` from a 0-HP creature sticks; frightened 2 shows −2 on every check with the reason | Degree bands, nat 20/1, stacking properties (highest bonus / worst penalty per type), effect add→remove restores `effective()` exactly, RNG determinism, golden examples from Player Core; override fires no events beyond its own; pinned field: engine write skipped with a note, rest of the result written |
| M3 ✓ | **Rules core II** (§7.3, §7.7–7.8): action step queue with persisted `pending` queue; steps branch on outcomes; before/after/timing hooks on effects (timing driven by a minimal turn-start/turn-end step that M5's encounter will call); fixed hook ordering, fortune/misfortune; reaction prompts and `needsDecision` pauses with `resolveDecision` and `cancelAction`; whole-action undo including half-finished; `actionPending` blocking; re-validation after an override during a pause; depth/step limit. Tested with hand-written freeform effects: the test spell in §7.4 (2 actions, attack roll, 2d6 poison, Fortitude save, nauseated by degree) and a Raise a Shield effect (+2 circumstance AC, Shield Block reaction prompt on `applyDamage`). **Shipped:** `campaign.pending` schema v3, interim `fields.actions`, `fields.spellcasting` / `fields.shield`, `/cast` `/raise` `/damage` `/turnstart` `/turnend` `/decide` `/accept` `/decline` `/answer` `/cancel` (the short forms are removed in M3.3, §7.14); override of queue actions is rejected (use setField/addEffect). **Deviations:** reaction prompts on `applyDamage` fire after IWR and before HP changes; `killEntity` stays on the M2 consequence path; fortune/misfortune apply to queue `check` steps, not the standalone `rollCheck` command; no `whisper` command yet. | The test spell resolves end to end from the debug page with one event per step, all `caused_by` the root; a Shield Block prompt pauses the action, survives a server restart, and resumes; undo during the pause removes the whole action | Scripted-dice scenario tests per branch (crit/hit/miss × save degrees); pinned HP during the spell: rolls happen, HP write skipped and noted; paused queue persists across reload and rebuild == live; undo of a half-finished action restores the pre-action projection; override during a pause then resume re-validates (and cancels when invalid); depth limit rejects and writes nothing; fortune + misfortune cancel |
| M3.1 ✓ | **Registries and hook scope** (§7.12): one file per step, command, hook kind, before-op, and placeholder, discovered at build time into a committed `registry.generated.ts`. `buildRegistry` fails closed on a duplicate kind, a missing handler, or an unknown kind. Effects on items, features, and every map including World; schema v4 `maps.effects`. Optional hook `reach` (`self` by default, `carrier`, `map`, `aura`) collected by the scope walk (self, carried to depth 4, map-mates and what they carry, the map, then parents to World). `effective()` names the other bearer. **Shipped:** debug-page effect target lists entities and maps, accepts hook JSON, and has ring / blessed-ground / aura presets. **Deviations:** turn-start/turn-end pushes stay on the actor; aura has no radius; `conditions.ts` and `test-content.ts` stay unsplit; a reaction on a non-creature no-ops. | `bun test` covers registry freshness and hook-scope scenarios; a v3 file opens at v4 with every row kept; a carried item's `carrier` modifier shows on the wielder's `effective()` | Registry duplicate / missing / unknown / freshness; walk order, carrier, aura, map, World, sibling, dedupe, depth N vs N+1; add/remove on an item and a map (undo, fold, reopen); migration v3→v4; property sequences can add those effects |
| M3.2 ✓ | **Activities** (§7.13, v5.3: no generators, no replay). **Shipped:** `defineActivity` + `<kind>.activity.ts` discovered by `gen:registry` (`ACTIVITY_KINDS`, duplicates fail); `startActivity` / `/activity` ( `/cast` and `/raise` are aliases; all three short forms and the `castSpell`/`raiseShield` kinds are removed in M3.3); short-lived `activity` entities; `run(a, step)` returns `{do, next}` / `{do?, done}`; named outputs at `a[step.as ?? step.kind]` (`attackRoll`, `savingThrow`, `rollDamage`, `applyDamage`, `spendActions`; no `check`/`damage`); shared `campaign.pending` `{ queue: [{activityId, step, depth, id}], paused? }`; one top-level activity per actor; child activities via a `startActivity` step; `adjustActivity` for Shield Block and reaction writes; Shield Block is a `rollDamage` reaction; `/damage` uses the `test-damage` activity so it shares that path (replaced in M3.3 by a command-owned activity; test activities move to `__fixtures__`, §7.14 item 7); purity lint on `*.activity.ts`; schema v5 with legacy pending cancelled by a note. Strike, Power Attack, Raise a Shield, and the test spell are activity files. **Deviations:** `startActivity` command field is `activity` (not a second `kind`) so it fits the command discriminated union; `check` remains a stored-hook alias that matches `attackRoll` and `savingThrow` (removed in M3.3, §7.14 item 8); applyDamage still accepts a generic `path` to an `{current,max}` HP object (used by Shield Block remainder, not a shield special case); extra `activityAdvanced` events exist when `run()` refills the queue; between-steps persist is not reachable in the one-command-one-transaction model (pause restart is). | `/activity strike fighter goblin` resolves end to end with one event per step, all `causedBy` the root, outputs at `a.spendActions` / `a.attackRoll` / `a.rollDamage` / `a.applyDamage`, and the activity entity is gone afterwards; the test spell and Raise a Shield work as activities; a Shield Block reaction pauses, survives a restart (resumes from `a.step` and the queue), reduces the damage, and resumes; a reaction starts a child activity that runs before the parent continues and cancels or redirects it; undo during the pause removes the whole activity tree including its entities | Scripted-dice scenarios per branch for Strike, Power Attack and the test spell; `run(a, step)` unit tests per index; output-name convention test; child activity test; two actors interleave, busy actor `actionPending`; restart mid-pause resumes with no re-run and rebuild == live; reaction downgrade / order decision; pinned HP; purity lint; registry duplicate/missing/unknown for activities; legacy-pending migration |
| M3.3 | **Slash commands from the registry, no aliases; all systems as activities/steps/hooks** (§7.14). **Slash:** every command invocable as `/<commandKind>` (case-insensitive; `buildRegistry` rejects case-only collisions); each `*.command.ts` declares `slash: { usage, parse(tokens, state) }` in `defineCommand`, or gets a default parser and usage from its zod schema (positional fields, id-or-name resolution, `key=value`, JSON tokens); `/<kind> {json}` for every command; `commands/slash.ts` reduced to tokenize + registry lookup + JSON form; unknown name lists the registered commands, bad args return usage; all aliases removed (`/activity` `/cast` `/raise` `/accept` `/decline` `/decide` `/answer` `/check` `/effect` `/uneffect` `/kill` `/turnstart` `/turnend` `/cancel`); `castSpell`, `raiseShield`, `startTurn`, `endTurn` command kinds removed; `/resolveDecision <optionId | [step atoms]> [rootSeq=N] [decisionId=X]` (defaults to the paused decision, mismatch → `badDecision`); `/cancelAction [activityId]`; debug page, CLI and server tests on canonical commands. **No test content ships:** test activities (`test-damage`, `test-ruling`, `test-child`, `test-limit`, `engine-steps`, `test-venom-bolt`) and all of `rules/test-content.ts` move to `__fixtures__` (tests inject them with `withTestActivities`). `/damage`, `addEffect`, `removeEffect` run in a **command-owned activity** (`kind: "command"`, optional `steps(a, step)` in `defineCommand`; damage = `rollDamage` then `applyDamage` of `a.rollDamage.total`, reactions still offered). **Hooks:** every hook names an exact step kind; `on: "check"` removed; `on` validated against `STEP_KINDS` at build and on `addEffect`/`setField`. **Systems:** no rule decisions outside activities/steps/hooks (plumbing and pure math helpers only); `rules/conditions.ts`, `ConditionSlug` and effect kind `condition` removed — conditions are `fields.attributes.<slug>` written by `setAttribute`/`adjustAttribute` steps, with hooks (`when` attribute predicate, `{attr}` placeholder) in shipped core-rules content on the World (`dying`, `wounded`, `doomed`, `unconscious` incl. its implications, `dead`, `off-guard`, `prone`); read-time implications removed from `effective.ts`; `rules/consequences.ts` removed, its logic as World `after` hooks on `applyDamage` and attribute changes (`die`, `knockOut`, `startDying`, new `leaveInitiative`); `rules/turn.ts` removed, turns as `start-turn` / `end-turn` activities (`turnStart`, `turnEnd`, `expireEffects`, `resetActions` steps; timing hooks fire on them; in encounter `end-turn` starts the next `start-turn`). **No migrations:** no existing campaigns; schema bump only, older files rejected `unsupportedSchema`. | `/startActivity strike fighter goblin`, `/STARTACTIVITY raise-a-shield fighter`, `/startActivity end-turn fighter`, `/resolveDecision use` and `/cancelAction` work from the debug page; every alias string returns `unknown command`; `/damage goblin 2d6 fire` still offers Shield Block and the block reduces the damage; a goblin at 0 HP dies and leaves initiative, a PC goes dying 1 (2 on crit) and dying 4 kills, all through visible World hooks that can be pinned or removed (removing the death hook stops the death); a frightened-style attribute + hooks fixture gives −N status and drops by 1 at `end-turn`; no `test-*` id, `conditions.ts`, `consequences.ts` or `turn.ts` remains in shipped code | Reachability test over `COMMAND_KINDS` (case-insensitive name + JSON-form round trip per kind); per-command parse/usage tests (custom and default parsers, id-or-name, `key=value`, JSON tokens, bad args → usage); alias list → `unknown command`; `castSpell`/`raiseShield`/`startTurn`/`endTurn` payloads rejected `schema`; `buildRegistry` rejects a case-only collision; `/resolveDecision` option id, step-atom array, stale `rootSeq`/`decisionId` → `badDecision`; **no shipped activity, step, hook, effect or content id starts with `test-`, no file under `rules/activities/` is a fixture, and no non-test file imports `__fixtures__`**; `ACTIVITY_KINDS` equals the five real kinds; fixture tests pass via `withTestActivities`; `/damage` formula and fixed amount with Shield Block, cancel and undo; hook `on: "check"` or unknown kind fails `buildRegistry`, `addEffect` with it rejected; attribute hooks: `when` predicate, `{attr}` placeholder, modifier and turnEnd timing; death/dying/KO/leave-initiative scenarios via World hooks (scripted dice), pinned HP / pinned attribute skip-and-note, a hook pinned off stops that consequence; `start-turn` / `end-turn` run timing hooks, expiry and action reset as steps, and the encounter order advances; a static check that `rules/` has no `conditions.ts` / `consequences.ts` / `turn.ts`; opening an older schema file → `unsupportedSchema` |
| M4 | **ORC content import** (was M3): importer for 3 Monster Core creatures + conditions as effect data with hooks (ORC gate, lore strip, denylist) + hand-authored L1 fighter, loaded into versioned `templates`; Foundry rule elements mapped to our modifier/hook kinds where possible, the rest flagged in the import report (§7.9); generates first-class `*.activity.ts` / `*.step.ts` files into `content/generated/` (§7.13; no overrides, any duplicate kind fails the build; wrong output is fixed in the importer and regenerated); `spawnEntity {templateId}` records the template version | Generated JSON committed with Foundry commit hash; import report lists skipped OGL docs and unmapped rule elements; re-import adds versions without touching instances | OGL doc skipped; denylist hit fails build; snapshot of 3 creatures; rule-element mapping tests (frightened, off-guard, prone, a resistance) |
| M5 | **One combat** (was M4), mostly content on top of M2–M3: `startEncounter`, initiative, turns (turn-start/end timing), 3 actions + reaction, MAP, Strike/Stride/Step/Stand/Drop Prone/End Turn as step lists, damage + IWR, nonlethal, dying/wounded/recovery, off-guard/prone/frightened; `killEntity` as an action; `legalCommands` | CLI or debug page fight: fighter vs 2 goblins to a winner; a player can `killEntity` a goblin mid-fight and the engine removes it from initiative and ends combat; an override that sets goblin HP 0 just sets HP 0 | Scripted-dice scenario tests; skeleton resistance; `legalCommands` ⊆ accepted by `execute`; event-driven death (damage to 0 → dead, nonlethal → unconscious, PC → dying 1 / 2 on crit); frightened decrements at end of turn and tolerates an override removing it |
| M6 | **Server + F&F UI** (was M5): `Bun.serve` + ws, UI embedded in the exe, chat feed projection with inline roll cards (with the "why" breakdown), decision/reaction prompt cards, input with slash commands, quick actions from `legalCommands`, sidebar (grid map, breadcrumb, character cards, edit drawer as override), undo / rewind-to-here, log view with source badges | Two browser tabs on the compiled `gm-engine.exe` play the M5 fight with the same state; every UI action is visible as a command in the log | Protocol zod tests; resync-by-seq; projection snapshot tests; one Playwright smoke test of the fight |

Phase 1 exit check: one player can explore three nested maps, start the fight, play it out or end it by fiat, answer a reaction prompt, undo, rewind, branch (copy the file), and reload. All of that through commands, with nothing UI-only.

### Phase 2: AI layers (same commands)

| # | Milestone | Done when | Tests |
|---|---|---|---|
| M7 | **Jev:** player text → `legalCommands` choice; gate nouls; monster tactics; reaction prompts and other option-list decisions; thresholds, shuffle-recheck; fallback stub | Free-text "I hit the nearer goblin" works on PC turns; monsters act and react via Jev | Fake DecisionPort routing tests; `evals/intent.jsonl` ≥ 50 incl. adversarial ("I hit for 50"); latency recorded |
| M8 | **Director toolset:** tool defs generated from command schemas; tool loop with `source: ai`; narrative writes free; `useEngineAction` during encounter; answers `needsDecision` pauses with step atoms within `bounds`; plot summary | Director builds a scene, introduces an NPC, starts the encounter, rules on a decision pause; rejected mechanical calls are visible in the log | "AI can't setField HP in encounter"; "AI direct write to pinned path rejected, AI override writes it"; "AI decision answers go through hooks and pins"; recorded-fixture tests |
| M9 | **NPC voices + memory v1:** per-NPC episode memories from `event_perceivers`; latest-N + tags + FTS5; director plot; derived-memory deletion on rewind/undo; journal view; `editMemory`/`pinMemory` | Talk to an NPC, leave, come back two scenes later: it remembers only what it saw | Context-builder isolation test (NPC B's memory never in NPC A's prompt); rewind deletes derived memories test; `evals/memory` recall cases |
| M10 (opt) | Vector retrieval / MemPalace trial behind `MemoryPort`, only if M9 evals show misses | Eval recall improves measurably | A/B on `evals/memory` |

## 14. Open questions for Bradley

1. **Product name / brand.** It needs its own name (no "Pathfinder"). Also: do you want a "compatible with" line at all, given it means checking Paizo's current compatibility terms? Code license for the engine (MIT/Apache vs closed) is part of this.
2. **Player authority vs fairness in multiplayer.** Phase 1 gives *every* player full override and lets any player answer GM decision pauses. When there are several players, should overrides and GM rulings need the table owner or a vote, or is "anyone can, everything is logged" enough?
3. **Theater-of-mind combat.** Phase 1 requires a gridded map for combat. With decision pauses (§7.8), gridless combat could resolve targeting, reach and areas by asking. Do you want that eventually, or is "a fight always spawns a battlemap child node" fine?
4. **Jev access, director model and voice runtime** (Phase 2, carried over from v1). Do you have a TypeSafe Direct key? Which premium model? Local GPU for NPC voices, or a cheap hosted model? Acceptable latency per PC action?
5. **Undo during a pause.** Undo removes the whole paused action and, with it, anything that happened after the action started (a chat line, an override made during the pause). Is that acceptable, or should undo during a pause only drop the action's own events (which means a rebuild with gaps instead of a simple rewind)? Implemented default (M3): rewind to just before `pending.rootSeq`, so chat/overrides during the pause are deleted with the action; still open for Bradley.
6. **Who decides.** Reaction prompts go to the reacting creature's controller. For GM-side decisions in Phase 1 (rulings, hook order, monster reactions), is "any player" fine, or should there be a designated GM seat? Implemented default (M3): any player may answer any decision; AI may answer when decider is `gm` or a gm-controlled entity; still open for Bradley.
7. **Damage at 0 HP.** Event-driven death fires when a damage step leaves a creature at 0 HP, including one an override left at 0. Should damage that deals 0 after resistance also count, or only damage that actually reduced HP? Implemented default (M3): only damage that reduced HP, or hit an entity already at 0 for at least 1; still open for Bradley.
8. **Nested activities. Resolved (Bradley, 2026-10-29; part of the M3.2 core design since v5.3, 2026-11-01):** some reactions are themselves activities (Attack of Opportunity is a Strike). A reaction may start a **child activity** whose root event is `causedBy` the parent step that triggered it. Its steps go to the front of the shared queue, the parent waits until the child finishes, the child may write the parent's fields before the parent's next `run`, children nest to the depth limit, and undo removes the parent with all its children (§7.13 item 6). The AoO content itself is M5.
9. **Generated vs hand-written activities. Resolved (Bradley, 2026-10-29): no overrides.** Generated `*.activity.ts` / `*.step.ts` files are first-class; any duplicate kind, generated or hand-written, fails the build. Wrong imported content is fixed in the importer and regenerated (§7.13 item 9).
10. **Replay mismatch. Obsolete (superseded in v5.3, 2026-11-01):** activities no longer replay on resume; a paused or restarted activity continues from `a.step` and the queue in state (§7.13 item 4), so a replay mismatch cannot happen.
11. **Same step kind twice in one activity. Resolved (Bradley, 2026-11-01):** step helpers such as `attackRoll(...)` return plain step objects `{ kind, params, as? }`, and `do` is an array of them. `as` is optional and defaults to the kind; the runner writes the step's output to `a[step.as ?? step.kind]`. Example: `attackRoll(a.actor, a.target2, { as: "secondAttack" })` → output at `a.secondAttack`. Without `as`, a repeat overwrites the entity field and the earlier value stays in the event log (§7.13 item 2).
12. **Hooks that say `on: "check"`. Resolved (Bradley, 2026-11-01):** M3.2 let a hook say `on: "check"`, meaning "fire on any attack roll or saving throw", left over from the M3 `check` step kind. Every hook must now name the exact step kind it matches (`attackRoll`, `savingThrow`, …). `check` is removed in M3.3, and code hooks are checked against `STEP_KINDS` at build time (§7.14 item 8). There are no existing campaigns, so nothing is migrated.
13. **Conditions and compatibility. Resolved (Bradley, 2026-11-01):** conditions are attributes plus hooks, not a separate concept (§7.14 item 10). There are no existing campaigns, so pre-release changes need no migration or back-compat: bump the schema version and treat old files as unsupported. The never-delete-prod-data / additive-migration rule applies from the first release.
