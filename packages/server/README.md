# @gm-engine/server

Bun HTTP and WebSocket process. `src/main.ts` is the binary entry (`bun run dev`, `bun run build:win`).

| Path | What it is |
| --- | --- |
| `src/main.ts` | Data dir, port, LM Studio port, `Bun.serve`. |
| `src/handler.ts` | Routes. Stamps the GM actor. No client-supplied actor. |
| `src/model-jobs.ts` | Linking and detail jobs after `linkWorld` / `detailItem`. |
| `src/bundled-assets.ts` | Embedded map image and PWA icons. |
| `src/registry.ts` | Open campaign files under the data dir. |
| `src/hub.ts` | Per-campaign WebSocket rooms and the debug flag. |
| `src/shipped-generators.ts` | Embedded generator catalog passed into every apply. |
| `src/args.ts` | CLI flags. |
| `src/data-dir.ts` | User data folder. Never the exe or the cwd. |
| `src/origin.ts` | Loopback accepts any origin. `--lan` is stricter. |

State changes go through `CampaignStore.apply`. Replay and rewind do not call the model port. `createApp` takes HTML strings so handler tests stay offline.
