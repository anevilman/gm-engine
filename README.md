# gm-engine (codename)

An AI game master for a tabletop RPG. Rules come from ORC-licensed Remaster content, imported from the Foundry VTT system data (ORC-licensed documents only).

- Code owns rules, dice and state. AI only narrates and picks typed commands.
- Phase 1 is player-driven with no AI: maps, chat with inline dice, a sidebar, one combat. Phase 2 adds the AI layers using the same commands.
- It ships as a single Bun-compiled binary (Windows x64 first) that serves the UI on localhost.

**Status: M13** (history and the calendar). M0–M9, M11, and M12 are done. M10 is not started. Maps, entities, chat, combat, generators, linking, and the detail pass go through commands into one SQLite file per campaign. The compiled binary serves the play UI at `/` and the debug page at `/debug`. See [PLAN.md](PLAN.md) for the design and [AGENTS.md](AGENTS.md) for the agent map.

## Develop

```
bun install
bun run typecheck
bun run lint
bun test
bun run check:licensing
bun run check:denylist
bun run dev          # http://127.0.0.1:7777  (--no-browser)
bun run build:win    # dist/gm-engine.exe
```

The server binds `127.0.0.1`, creates the user data folder (`%APPDATA%\gm-engine` on Windows, `$XDG_DATA_HOME/gm-engine` or `~/.local/share/gm-engine` on Linux), and serves the play UI at `/` (Legal/NOTICE in the ☰ menu) plus the debug page at `/debug`. Flags: `--port N`, `--no-browser`, `--data-dir PATH`, `--lan`.

Every control posts a command (`POST /api/campaigns/:id/commands`) or canonical slash text. `bun run play` is still only a pointer at the UI.

## Licensing

- Engine code: license TBD. Until one is chosen, all rights are reserved. See [LICENSE](LICENSE).
- Generated rules data (`packages/content/data/**`) is Adapted Licensed Material under the ORC License. See [LICENSE-CONTENT](LICENSE-CONTENT) and [NOTICE](NOTICE).
- This is an unofficial project, not affiliated with or endorsed by Paizo Inc. The project and product names don't use Paizo trademarks.
