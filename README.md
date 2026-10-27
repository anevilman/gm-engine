# gm-engine (codename)

An AI game master for a tabletop RPG. Rules come from ORC-licensed Remaster content, imported from the Foundry VTT system data (ORC-licensed documents only).

- Code owns rules, dice and state. AI only narrates and picks typed commands.
- Phase 1 is player-driven with no AI: maps, chat with inline dice, a sidebar, one combat. Phase 2 adds the AI layers using the same commands.
- It ships as a single Bun-compiled binary (Windows x64 first) that serves the UI on localhost.

**Status: M1 world store.** Maps, freeform entities, chat, overrides, undo, and rewind go through commands into one SQLite file per campaign. The compiled binary serves an ugly debug page at `/` (also `/debug`). See [PLAN.md](PLAN.md) for the design and [AGENTS.md](AGENTS.md) for contributor and agent rules.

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

The server binds `127.0.0.1`, creates the user data folder (`%APPDATA%\gm-engine` on Windows, `$XDG_DATA_HOME/gm-engine` or `~/.local/share/gm-engine` on Linux), and serves the debug page with a Legal section (NOTICE). Flags: `--port N`, `--no-browser`, `--data-dir PATH`, `--lan`.

The debug page creates and opens campaigns, edits the map tree, spawns and moves generic entities, edits fields and notes as player overrides, posts chat, and shows the live event log (undo, and rewind-to-here). Every button calls `POST /api/campaigns/:id/commands`. `bun run play` is still only a pointer at that page.

## Licensing

- Engine code: license TBD. Until one is chosen, all rights are reserved. See [LICENSE](LICENSE).
- Generated rules data (`packages/content/data/**`) is Adapted Licensed Material under the ORC License. See [LICENSE-CONTENT](LICENSE-CONTENT) and [NOTICE](NOTICE).
- This is an unofficial project, not affiliated with or endorsed by Paizo Inc. The project and product names don't use Paizo trademarks.
