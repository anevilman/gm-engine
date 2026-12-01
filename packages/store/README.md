# @gm-engine/store

One SQLite file per campaign. The event insert and the projection update share a transaction. Rebuild-from-log must equal live state.

Entry: `src/index.ts`.

| Path | What it is |
| --- | --- |
| `src/campaign-store.ts` | Open, apply, undo, rewind, branch-by-copy. |
| `src/schema.ts` | `SCHEMA_SQL`, `SNAPSHOT_EVERY`, `UnsupportedSchemaError`. |

The store stamps event time. Core leaves `ts` as `""`. A file whose `schema_version` is not `SCHEMA_VERSION` throws `UnsupportedSchemaError`. There is no migration.
