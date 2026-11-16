# Repo layout, stack and distribution

## Repo layout
```
gm-engine/                      (codename; rename before public)
  AGENTS.md  PLAN.md (index)  docs/plan/*  NOTICE  LICENSE  LICENSE-CONTENT (ORC)
  packages/
    core/      # pure TS: WorldState, commands (zod), policy, handlers, invariants, fold, inverse patches,
               # registries, rules/ (rng, dice, modifiers, effective, steps, hooks, activities, decisions, grid). No I/O.
    content/   # Foundry importer (ORC gate, Reserved-Material strip, denylist), core rules content, generated/
    store/     # one SQLite file per campaign: templates, events, event_perceivers, projections, snapshots; rewind/undo, backups, branch-by-copy
    server/    # Bun.serve + ws: CommandEnvelope in, events out, resync by seq; src/main.ts = binary entry (data dir, port, open browser)
    web/       # debug.html (the debug page) and the React F&F UI (index.html imported by the server, bundled by Bun)
    cli/       # same commands in a terminal (`bun run play`)
    ai/        # Phase 2: jev/, director/, voice/, memory/, fakes/ — depends on core, never the reverse
  evals/       # Phase 2: intent, gate, director, memory cases
  .github/workflows/ci.yml
```

## Stack
Bun (runtime, workspaces, `bun install`, `bun test`), TS strict (`bunx tsc --noEmit`, since Bun doesn't typecheck), fast-check for property tests, Zod (+ `zod-to-json-schema` for tool defs), ESLint.
- **`bun:test`** covers describe/it/expect, mocks and snapshots; no Vitest. If a gap appears (e.g. a browser-mode component test), add Vitest only for that package and note it here.
- **`bun:sqlite`** (synchronous, transactions, WAL, FTS5 checked by a smoke test) instead of better-sqlite3.
- **`Bun.serve`** with built-in WebSockets instead of Fastify.
- **The Bun bundler builds the UI** through an HTML import (`import index from "../web/index.html"` in the server routes), so `--compile` embeds it. No Vite; if HMR or a plugin gap ever hurts, Vite can return with `dist/` embedded via `--asset`.
- Phase 2 additions: ai.md.

## The binary
```
bun build packages/server/src/main.ts --compile --minify --sourcemap --bytecode \
  --target=bun-windows-x64 --outfile dist/gm-engine.exe        # bun run build:win (build:linux for Linux)
```
- Starts the server on `127.0.0.1:<port>` (default port, falling back to a free one), then opens the UI in the default browser (`cmd /c start "" http://localhost:<port>`; later `open` / `xdg-open`).
- Flags: `--no-browser`, `--port`, `--data-dir`.
- Content data (generated templates JSON, core rules content) is embedded with `with { type: "file" }` imports and seeded into each new campaign.
- Windows exe metadata (icon, title, version) needs a native Windows build; Bun can't set it when cross-compiling.

## Targets
First Windows x64 (Bradley is on Windows). Later Linux x64 and macOS arm64/x64 from the same command with another `--target`; macOS needs codesigning.

## User data folder
Resolved at startup, never relative to the exe or the working directory: Windows `%APPDATA%\gm-engine\`; Linux `$XDG_DATA_HOME/gm-engine/`; macOS `~/Library/Application Support/gm-engine/`. `--data-dir` overrides it for tests and portable use.
- `campaigns/<id>/campaign.sqlite`: the live campaign.
- `campaigns/<id>/backups/<ts>-pre-rewind-<X>.sqlite`: pre-rewind copies (state.md).
- Branch = copy to `campaigns/<newId>/campaign.sqlite`.

## Multiplayer (later, not Phase 1)
Friends connect to the host's server over LAN or a tunnel (Tailscale, Cloudflare tunnel). The server binds `127.0.0.1` by default; `--lan` binds `0.0.0.0`, and remote access will need a join token. No hosted service.

## Not bundled
Local NPC models (Ollama / llama.cpp) run as separate processes over their OpenAI-compatible HTTP API. API keys come from env or a config file in the data folder, never embedded.

**Later option:** a Tauri wrapper (native window, tray, installer) around the same server binary as a sidecar. Not needed for Phase 1.

## CI (GitHub Actions, `.github/workflows/ci.yml`, every push to main)
1. `ubuntu-latest`: `bun install --frozen-lockfile` → `check:registry` (before typecheck regenerates it) → typecheck → lint → `bun test` (includes rebuild == live) → licensing / denylist checks.
2. `windows-latest`, after job 1: `check:registry`, registry tests on Windows paths, the FTS5 smoke test, then native `bun build --compile --target=bun-windows-x64 … --outfile dist/gm-engine.exe`; smoke test (`gm-engine.exe --no-browser --data-dir %RUNNER_TEMP%\gmdata --port 0`, `GET /health`, create a campaign, check the `.sqlite` exists, `POST` a `say`, `GET` events, exit); upload the exe as an artifact (plus a `.xex` copy, since Chrome blocks direct unsigned .exe downloads), and on `v*` tags attach it to a GitHub release.
