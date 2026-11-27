# gm-engine plan (index)

gm-engine (codename) is a game-master console with an AI assistant, running PF2e Remaster rules from ORC-licensed content. A human GM runs the game, combat included, and has final authority. Every state change is a typed command recorded in a per-campaign SQLite event log; a pure TypeScript rules engine resolves game systems as activities, steps and data hooks; the GM can pin or override anything and undo or rewind at will. Phase 1 is the GM console with no AI (map tree, combat tracker, roll cards, random-table generators), shipped as one Bun binary. Phase 2 adds an assistant on local models that proposes changes the GM approves, fills in generated details, voices NPCs on request, and makes map images; it uses the same commands and never sets numbers itself.

**Current milestone: M6** (browser smoke of the M5 combat on the compiled binary; M0–M5 done). Next: GM role, GM console, then the generator design (M9).

## Plan files (`docs/plan/`)
- [overview.md](docs/plan/overview.md): vision, phases, scope guard, architecture, licensing rules, research provenance.
- [state.md](docs/plan/state.md): world model, storage tables, events, authority and pins, invariants, rewind/undo/branch.
- [rules-engine.md](docs/plan/rules-engine.md): registries, step kinds, degrees, placeholders, runner, limits, decision pauses, `effective()`.
- [activities.md](docs/plan/activities.md): activity files, `run(a, step)`, named outputs, queue, children, command-owned activities, turns.
- [hooks.md](docs/plan/hooks.md): effects, the six hook kinds, reach and scope walk, timing, ordering.
- [commands.md](docs/plan/commands.md): envelope, results, command groups, policy, slash syntax, clients.
- [content.md](docs/plan/content.md): Foundry data, ORC import, rule-element mapping, attributes, core rules content.
- [ui.md](docs/plan/ui.md): debug page, the GM console, and the current M4.2 UI.
- [ai.md](docs/plan/ai.md): the assistant: role, autonomy, approval flow, interaction surface, local model and image ports, image maps (Phase 2).
- [generators.md](docs/plan/generators.md): random-table generator system (design stub; settled in M9).
- [memory.md](docs/plan/memory.md): derived memory design and research (Phase 2).
- [distribution.md](docs/plan/distribution.md): repo layout, stack, binary, data folder, CI.
- [milestones.md](docs/plan/milestones.md): done milestones and the full scope of M6 onward.
- [questions.md](docs/plan/questions.md): open questions for Bradley.

Rules readings: [docs/rules-questions.md](docs/rules-questions.md). Contributor and agent rules: [AGENTS.md](AGENTS.md).
