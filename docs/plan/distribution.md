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
    web/       # debug.html, React F&F UI (index.html imported by the server, bundled by Bun), PWA manifest/icons/SW
    cli/       # same commands in a terminal (`bun run play`)
    ai/        # Phase 2: assistant/, ports/ (ModelPort, ImagePort), memory/, fakes/ — depends on core, never the reverse
  evals/       # Phase 2: fill, lookup, voice, memory cases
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
- Starts the server on `127.0.0.1:<port>` (default **7777**, falling back to a free one), then opens the UI in the default browser (`cmd /c start "" http://localhost:<port>`; later `open` / `xdg-open`). The default port is fixed so a Tailscale Serve mapping stays valid across runs. If 7777 is busy, the process warns that the Tailscale URL will not reach it.
- Flags: `--no-browser`, `--port`, `--data-dir`, `--lan`, `--allowed-origin` (repeatable). Loopback binds accept any `Origin` so a Tailscale HTTPS proxy works; `--lan` allows same-origin or an explicit `--allowed-origin`.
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

The UI is a PWA, so it can be installed on a phone on the same tailnet. Tailscale Serve HTTPS ports are 443, 8443, and 10000; use 10000 if the others are already taken:

```
tailscale serve --bg --https=10000 http://127.0.0.1:7777
```

Keep it tailnet only; do not enable funnel. The phone needs the Tailscale app connected, then open `https://<machine>.<tailnet>.ts.net:10000/`. On Android Chrome use Install app; on iOS Safari use Share → Add to Home Screen.

## Not bundled
Local NPC models (Ollama / llama.cpp) run as separate processes over their OpenAI-compatible HTTP API. API keys come from env or a config file in the data folder, never embedded.

**Later option:** a Tauri wrapper (native window, tray, installer) around the same server binary as a sidecar. Not needed for Phase 1.

## CI (GitHub Actions, `.github/workflows/ci.yml`, `workflow_dispatch` only)
1. `ubuntu-latest`: `bun install --frozen-lockfile` → `check:registry` (before typecheck regenerates it) → typecheck → lint → `bun test` (includes rebuild == live) → licensing / denylist / import checks.
2. `windows-latest`, after job 1: `check:registry`, typecheck, lint, and the full `bun test` suite. Builds are local only (`bun run build:win` → `dist/gm-engine.exe`); CI does not compile, upload artifacts, or attach releases.
