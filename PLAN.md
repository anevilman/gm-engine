# gm-engine plan (index)

gm-engine (codename) is an AI game master in the spirit of Friends & Fables, running PF2e Remaster rules from ORC-licensed content. Every state change is a typed command recorded in a per-campaign SQLite event log; a pure TypeScript rules engine resolves game systems as activities, steps and data hooks; players can pin or override anything and undo or rewind at will. Phase 1 is a player-driven slice with no AI (map tree, chat with roll cards, one combat), shipped as one Bun binary. Phase 2 adds Jev intent mapping, a director model and NPC voices that use the same commands and never set numbers themselves.

**Current milestone: M3.3** (slash commands from the registry; all systems as activities/steps/hooks; conditions as attributes; no test content ships).

## Plan files (`docs/plan/`)
- [overview.md](docs/plan/overview.md): vision, phases, scope guard, architecture, licensing rules, research provenance.
- [state.md](docs/plan/state.md): world model, storage tables, events, authority and pins, invariants, rewind/undo/branch.
- [rules-engine.md](docs/plan/rules-engine.md): registries, step kinds, degrees, placeholders, runner, limits, decision pauses, `effective()`.
- [activities.md](docs/plan/activities.md): activity files, `run(a, step)`, named outputs, queue, children, command-owned activities, turns.
- [hooks.md](docs/plan/hooks.md): effects, the five hook kinds, reach and scope walk, timing, ordering.
- [commands.md](docs/plan/commands.md): envelope, results, command groups, policy, slash syntax, clients.
- [content.md](docs/plan/content.md): Foundry data, ORC import, rule-element mapping, attributes, core rules content.
- [ui.md](docs/plan/ui.md): debug page and the F&F-style Phase 1 UI.
- [ai.md](docs/plan/ai.md): Jev, director, NPC voices, ports (Phase 2).
- [memory.md](docs/plan/memory.md): derived memory design and research (Phase 2).
- [distribution.md](docs/plan/distribution.md): repo layout, stack, binary, data folder, CI.
- [milestones.md](docs/plan/milestones.md): done milestones and the full scope of M3.3 onward.
- [questions.md](docs/plan/questions.md): open questions for Bradley.

Rules readings: [docs/rules-questions.md](docs/rules-questions.md). Contributor and agent rules: [AGENTS.md](AGENTS.md).
