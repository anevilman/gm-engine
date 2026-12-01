# @gm-engine/web

GM console. React, no Vite, no component library. Bun HTML-imports `index.html` so the compiled binary embeds the bundle.

| Path | What it is |
| --- | --- |
| `index.html` | Play UI. Served at `/`. |
| `debug.html` | Debug page at `/debug`. `{{NOTICE}}` is injected. |
| `src/main.tsx` | Browser entry. |
| `src/App.tsx` | Shell: campaign, socket, columns, menu. |
| `src/components/BottomBar.tsx` | Quick actions from `legalCommands`, plus the say box. |
| `src/components/WorldPanel.tsx` | Read-only world tree, Link, and Detail. |
| `src/components/MapPane.tsx` | Map grid. |
| `src/components/Chat.tsx` | Feed from `projectFeed`. |
| `src/projection.ts` | Chat projection. Snapshot-tested. |
| `src/reducer.ts` | Client state. Not the campaign log. |
| `src/socket.ts` | WebSocket. URL comes from `location`. |
| `src/sw-routing.ts` | Service worker. Network-first HTML. Never intercepts `/api` or the socket. |
| `manifest.webmanifest` | PWA name `gm-engine`. |

Every control posts a command or slash text. The chat Debug toggle is the exception: `{ type: "debug", enabled }` on that socket only.
