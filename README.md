# gm-engine

**A local AI assistant for a human game master, where deterministic code owns the rules.**

> Work in progress. Built and used by one developer; not a finished product.

## The problem

AI game-master tools let a language model track hit points, dice and rules. Models are probabilistic, so they get rules wrong and the game state drifts over a session. gm-engine splits the job: code is the single source of truth for rules, dice and state, and AI models only help the human GM with prep and narration.

## What it does

- **Rules engine in code.** Rules data comes from the open, ORC-licensed Remaster content, imported from public Foundry VTT system data. Dice, checks, combat and state changes all run as typed commands.
- **Event-sourced state.** Every change is an event in one SQLite file per campaign, so replay and rewind are exact and never call a model.
- **AI that proposes, never decides.** Local models running in LM Studio, with strict JSON-schema output, generate world content (maps, places, factions, NPCs), link it together and write detail passes. AI output can only go in as a proposal or note; the GM approves it, and code validates it.
- **Play UI.** A browser UI for maps, entities, chat with inline dice, combat and a world view, served by a single compiled binary on localhost.

## Stack

TypeScript on Bun, React 19, SQLite (`bun:sqlite`), Zod schemas, and LM Studio for local models. It's a monorepo with `core` (rules and commands), `store`, `content`, `ai`, `server` and `web` packages, about 400 automated tests, and it compiles to one Windows x64 executable.

## Status

Milestones M0 to M9, M11 and M12 are done: rules core, combat, generators, the AI linking pass and the per-item detail pass. M12.1 (feature attributes) is next, then M13 (history and the calendar). See [PLAN.md](PLAN.md) for the design.

## Run it

```
bun install
bun test
bun run dev          # http://127.0.0.1:7777
bun run build:win    # dist/gm-engine.exe
```

The AI features need [LM Studio](https://lmstudio.ai/) running locally with a model loaded. The server binds `127.0.0.1`. Flags: `--port N`, `--no-browser`, `--data-dir PATH`, `--lan`. Contributor and agent notes are in [AGENTS.md](AGENTS.md).

## Licensing

- Engine code: license TBD. Until one is chosen, all rights are reserved. See [LICENSE](LICENSE).
- Generated rules data (`packages/content/data/**`) is Adapted Licensed Material under the ORC License. See [LICENSE-CONTENT](LICENSE-CONTENT) and [NOTICE](NOTICE).
- This is an unofficial project, not affiliated with or endorsed by Paizo Inc. The project and product names don't use Paizo trademarks.
