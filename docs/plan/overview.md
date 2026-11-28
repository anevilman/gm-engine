# Overview

Codename **`gm-engine`**: a game-master console with an AI assistant, running PF2e Remaster rules from ORC-licensed content. A human GM runs the game, combat included, and has the final say. Code owns rules, dice and state, so neither the AI nor a typo can get rules or numbers wrong. Random-table generators lay out worlds, regions, settlements, maps, quests and NPCs; local models fill in the details and draw maps. Repo and package names must not contain "Pathfinder"/"PF2e" once public; the product name is open (questions.md).

## Phases
- **Phase 1: GM console, no AI.** The GM does everything through typed commands: build maps, move things, run combat, roll, strike, kill, edit any value, undo, rewind, and roll generators (generators.md). The state model, the command and event layer and one correct PF2e combat are done (M0–M5). The UI is a thin client over commands (ui.md).
- **Phase 2: the assistant, same commands** (ai.md). Local models only. The AI suggests, fills in generated details, voices NPCs on request, looks up rules and summarizes; every write it wants is a proposal the GM accepts, edits or rejects. Local image generation makes map images. Both model APIs come from LLM Chat Dev Bot, contracts TBD.
- **Last, optional:** a player view (`/play`).

## Scope guard
The main risk is building a full VTT. **Not planned:**
- Fog of war, walls/LOS, drawing tools. (Map images with a GM-aligned grid overlay are in scope: ai.md.)
- A token art pipeline, animations, sound, 3D dice.
- A character builder (one hand-authored L1 fighter only), a spell system, an inventory UI beyond a list.
- Accounts/auth (one GM on the console; the optional player view uses a "who am I" picker).

Rule of thumb: if a feature can't be expressed as an existing command plus a minimal view, it waits. Every UI button calls a command that is also a slash command and a CLI line. **No UI-only logic.**

## Architecture

```
 GM console        ─┐                     (Phase 2) assistant → propose → GM accepts   ModelPort  ImagePort
 CLI / slash cmds  ─┼─► Command (zod) ─► Policy ─► Handler ──► Events ─► Log (campaign.sqlite)
 (later) AI tools  ─┘     source+actor   (who may      │  activities           │
                                          do what)      │  narrative writes     ▼
                                                        │  overrides        fold → WorldState
                                                        ▼
                                  shared step queue + hooks (rules-engine.md) ──► step events (causedBy root)
                                                        ▼
                                              hard invariant check (reject only)
                                     projections: chat feed, sidebar view, journal, memories
```

- **WorldState** is a pure value: `fold(events)`.
- **Commands** are the only entry point (commands.md). Player, CLI, UI and AI send the same `Command` union. The transport attaches `source`. The server stamps `actor` from the connection and ignores a client-supplied actor.
- **Policy** decides per `(actor, command, state)` from the `PERMISSIONS` table: allow, deny, or require override. An actor `{kind:"engine"}` is a superuser and bypasses that table. Visibility is a separate read-side filter.
- **Handlers:** engine actions run as activities on the shared step queue (rules-engine.md, activities.md), with hooks on effects modifying and extending them; narrative writes are schema-validated patches; overrides (GM only) apply patches directly and fire no rules (state.md).
- **Invariants** run after every command and only reject. Consequences (death at 0 HP, …) are hooks firing on the step that caused them, never state scans.
- **Projections** are derived and rebuildable from the log: chat feed, sidebar, journal, memories (Phase 2).

## Licensing (build-time gates since M0)
The product may go public or commercial.
1. **ORC-only import.** The importer accepts a document only if `publication.license === "ORC"` (and `remaster === true`); everything else is skipped and counted in the import report. A unit test feeds it an OGL doc and asserts it is dropped.
2. **Strip Reserved Material** (Paizo setting lore, proper nouns, deities, places, named NPCs, art): drop `publicNotes`, `blurb`, flavor `description` HTML and `img`; keep only mechanical text for actions/abilities, enrichers rendered to plain text. A **denylist check** (seeded in `content/reserved-denylist.txt`: Golarion places, deities, named NPCs, factions) runs over all generated strings; a hit fails the build unless allow-listed with a reason. Generic creature names ("goblin warrior") are fine.
3. **`NOTICE`** in the repo root and an in-app "Legal" screen: the ORC Notice verbatim ("This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067 and available online at various locations. All warranties are disclaimed as set forth therein."); attribution for each Paizo source imported (Player Core, GM Core, Monster Core © Paizo Inc., with designers/authors as Paizo requests); our own attribution line; a Reserved Material notice for our own setting/brand; Apache-2.0 attribution for the Foundry PF2e system (source of the JSON), including its NOTICE if present. `bun run check:licensing` enforces NOTICE / LICENSE / LICENSE-CONTENT.
4. **ORC share-alike on mechanics.** Generated rules data is Adapted Licensed Material and ships under ORC (`LICENSE-CONTENT`). Engine code gets our own license (TBD; until then all rights reserved), with a lawyer read before any commercial release. Generated files carry `source: {pack, foundryId, foundryCommit, license: "ORC"}`.
5. **Trademark.** No "Pathfinder" in the product name, logo, domain, store listing, package names or UI strings. Any "compatible with" line needs Paizo's current compatibility-license terms checked first. ORC grants no trademark rights.
6. **Archives of Nethys** is for human cross-checking only, never an ingest source.

## Provenance
- Nothing is reused from P2EVTT (surveyed: ~9k lines, MIT, no tests, no rules beyond dice and degree) or any other VTT, including `dice.ts`, Pixi and Fastify code. All code is new.
- Research clones (read-only, never committed) live outside the repo in `/workspace/gm-engine-logs/pf2e-gm-archive-2026-11-02/research/`: `foundry-pf2e` (blobless sparse clone of `foundryvtt/pf2e` @ `be4ab21`), `mempalace` (@ `84582fb`), `P2EVTT` (reference only).

## Other plan files
state.md · rules-engine.md · activities.md · hooks.md · commands.md · content.md · ui.md · ai.md · generators.md · memory.md · distribution.md · milestones.md · questions.md
