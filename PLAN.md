# gm-engine plan (index)

gm-engine (codename) is a game-master console with an AI assistant, running PF2e Remaster rules from ORC-licensed content. A human GM runs the game, combat included, and has final authority. Every state change is a typed command recorded in a per-campaign SQLite event log; a pure TypeScript rules engine resolves game systems as activities, steps and data hooks; the GM can pin or override anything and undo or rewind at will. Phase 1 is the GM console with no AI (map tree, combat tracker, roll cards, random-table generators), shipped as one Bun binary. Phase 2 adds an assistant on local models that proposes changes the GM approves, fills in generated details, voices NPCs on request, and makes map images; it uses the same commands and never sets numbers itself.

**Current milestone: M12.1** (Feature attributes), then M13 (History and the calendar). M0–M9, M11, and M12 are done. M10 (Prep edit, pin, and reroll) is not started.

## Plan files (`docs/plan/`)
- [overview.md](docs/plan/overview.md): vision, phases, scope guard, architecture, licensing rules, research provenance.
- [state.md](docs/plan/state.md): world model, storage tables, events, authority and pins, invariants, rewind/undo/branch.
- [rules-engine.md](docs/plan/rules-engine.md): registries, step kinds, degrees, placeholders, runner, limits, decision pauses, `effective()`.
- [activities.md](docs/plan/activities.md): activity files, `run(a, step)`, named outputs, queue, children, command-owned activities, turns.
- [hooks.md](docs/plan/hooks.md): effects, the six hook kinds, reach and scope walk, timing, ordering.
- [commands.md](docs/plan/commands.md): envelope, results, command groups, policy, slash syntax, clients.
- [content.md](docs/plan/content.md): Foundry data, ORC import, rule-element mapping, attributes, core rules content.
- [ui.md](docs/plan/ui.md): debug page, the read-only world tree, the GM console, and the current M4.2 UI.
- [ai.md](docs/plan/ai.md): the assistant: role, autonomy, approval flow, interaction surface, local model and image ports, image maps (Phase 2).
- [generators.md](docs/plan/generators.md): random-table generator and world generation design.
- [memory.md](docs/plan/memory.md): derived memory design and research (Phase 2).
- [distribution.md](docs/plan/distribution.md): repo layout, stack, binary, data folder, CI.
- [milestones.md](docs/plan/milestones.md): done milestones (M0–M9, M11, M12) and the M10–M20 plan. M12.1 is the current slice, then M13. M10 is not started.
- [questions.md](docs/plan/questions.md): open questions for Bradley.

Rules readings: [docs/rules-questions.md](docs/rules-questions.md). Contributor and agent rules: [AGENTS.md](AGENTS.md).
