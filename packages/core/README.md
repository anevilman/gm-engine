# @gm-engine/core

Pure rules and command engine. No I/O, `Math.random`, `Date.now`, network, or model imports. Randomness comes from `WorldState.rng`.

Entry: `src/index.ts`. Protocol types also export from `src/protocol.ts`.

| Path | What it is |
| --- | --- |
| `src/commands/` | One file per command. Zod schema, handler, slash shape. |
| `src/execute.ts` | `execute()`: policy, then the handler. |
| `src/policy.ts` | `PERMISSIONS` and `policy()`. |
| `src/state.ts` | `WorldState` defaults and validation. |
| `src/types.ts` | Shared types. `SCHEMA_VERSION` lives here. |
| `src/fold.ts` | Rebuild state by folding the event log. |
| `src/rules/runner.ts` | Step queue. `runQueue`, `beginActivity`. |
| `src/rules/process-entry.ts` | One queue entry: before-hooks, the step, after-hooks. |
| `src/rules/runner-ops.ts` | Queue helpers (emit, enqueue, fill, cancel). |
| `src/rules/core/` | World-root rule modules (data hooks, not engine branches). |
| `src/rules/activities/` | Shipped activities. |
| `src/generators/` | Generator load, run syntax, and the seeded runner. |
| `src/legal.ts` | `legalCommands` for the quick bar. |
| `src/registry.generated.ts` | Generated. Do not edit. `bun run gen:registry`. |

`src/__fixtures__/` is test-only and is not shipped.
