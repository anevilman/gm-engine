# State: world model, storage, events, authority, undo

## World model
- **Maps form a tree.** The campaign root is `worldMapId`: a `region` with `parentMapId: null` and no grid. A new campaign starts with that map at id `world`. Maps do not store whether they are the root, and the engine never finds the root by generation tag. Other parentless maps are loose until `setWorldMap` points the campaign at one of them. Every placed map has `parentMapId`, set only by create and move. Sibling order is `mapChildren` (`linkSeq`, then id). `linkSeq` is written by those same events. The `children` list is derived in projection and is not stored. Example chain: world → Riverlands → Millbrook → Rusty Tankard → Cellar. Map kinds: `region | settlement | site | room | battlemap`. A map is **theater-of-mind** (no coordinates; entities are "in" it) or **gridded** (`grid: {cols, rows, squareFt: 5, blocked: Square[]}`; entities may have `{x,y}`). Phase 1 combat requires a gridded map. Moving between maps is `moveEntity` with `to: {mapId}`; entering a gridded map without coordinates leaves the entity "on the map, unplaced". Every map, the campaign root included, has `effects: EffectInstance[]` (hooks.md). Maps and entities also carry `prompt`, `description`, `generationTags`, and `visibility` (`"all"` or `"gm"`). Generated create and spawn start at `"gm"` until `reveal`. `generationTags` are not PF2e traits.
- **Entities.** Every thing is an `Entity`: `pc | npc | creature | item | feature` (doors etc.), plus short-lived `activity` entities (activities.md). Two layers:
  - **`fields`**: structured data the engine reads and writes (HP, AC, saves, effects, attributes, strikes, position…), zod-validated per kind. Creatures: `level, size, traits, ac, hp {current,temp,max}, perception, saves, speed, skills, strikes, effects, attributes`. Immunity, weakness, and resistance are `iwr` hooks on `effects`, not fields. Items (`quantity, bulk?, value?, strikeId?`) and features (`blocksMovement`) also carry `effects`. Interim fields until M5: `fields.actions` (`{left: 3, reaction: true}` when absent), `fields.spellcasting`, `fields.shield` (`{ hardness, hp: {current, max}, bt?, name? }`). `shield-broken` and `shield-destroyed` are ordinary attributes. Optional shield keys do not change the campaign file format.
  - **`notes`**: plain text `public` and `gm` (plus NPC `persona`). **The engine never reads notes.** Structured fields win on conflict; notes describe ("limps from an old wound") and don't restate numbers. The notes command lints stat-like numbers (`\d+\s*(hp|ac|dc)`) and returns a warning to the caller.
  - **Attributes** (what PF2e calls conditions) live at `fields.attributes.<slug>` (content.md).
  - `controller` is a player or `gm` (the human GM; the AI never controls a creature). `templateRef {templateId, templateVersion, license: "ORC"}` points at the template row. `pins: string[]` (below).
- **Location** = `{kind:"map", mapId, at?: Square} | {kind:"carried", by: EntityId}`. A chest's contents are carried by the chest. Inventory is derived (entities carried by me); location is the only source of truth, there is no carrying list. An entity carried off a map resolves its map through the carrier chain (`resolveMapId`).
- **Perception.** Every event gets perceiver rows at append time (`event_perceivers`): entities in the same map node that do not have the `no-perception` tag, plus the actor. Hidden GM events have no perceiver rows and `visibility: "gm"`. Phase 1 only stores them; Phase 2 per-NPC memory depends on it (backfilling later is impossible).
- Ids: entities `ent_<cmdId>`, maps `map_<cmdId>`. Core stamps `ts` as `""`; the store writes the ISO timestamp (informational, never read by rules).

## Storage: one SQLite file per campaign
`<data-dir>/campaigns/<id>/campaign.sqlite` (`bun:sqlite`, WAL, `foreign_keys=ON`). Branching = copying the file.

| Table | Columns | Notes |
|---|---|---|
| `campaign` | `id, name, schema_version, rng_state, pending, world_map_id` | One row. `world_map_id`, `rng_state`, and `pending` (the shared step queue) are projection state and rewind with it. |
| `templates` | `id, kind, version, source, license, data JSON`; PK `(id, version)` | Immutable; re-import adds a version. `license` must be `ORC`. `source` = `{pack, foundryId, foundryCommit}`. |
| `events` | `seq PK, campaign_id, ts, source, actor, authority, command JSON, patches JSON, inverse_patches JSON, caused_by, dice JSON` | `command` = `{cmdId, type, payload, visibility}`. `patches` may be `[]`. `dice` = `RollRecord[]` or null. |
| `event_perceivers` | `event_seq, entity_id`; PK both; FK → `events.seq ON DELETE CASCADE` | Indexed on `entity_id`. |
| `entities` | `id PK, kind, template_id, template_version, map_id, x, y, carried_by, state JSON` | Projection; `carried_by` projects `location.by`; item/feature effects live in `state`. |
| `maps` | `id PK, parent_map_id, name, kind, grid JSON, background JSON, notes JSON, effects JSON, prompt, description, generation_tags JSON, visibility, link_seq` | Projection of each map. Sibling order is `link_seq`, not a stored children list. |
| `encounters` | `id PK, map_id, round, order JSON, turn_index, active` | At most one active. |
| `snapshots` | `seq PK, state JSON` | Full projection every 200 events (`snapshotEvery`, configurable in tests), written inside the command transaction. |
| `memories`, `memories_fts`, `memory_sources` | memory.md | Phase 2. |

- **One transaction per command**: event rows, perceiver rows and projection updates commit or roll back together.
- **Rebuild** = latest snapshot ≤ target, then fold the rest (`CampaignStore.rebuild()`). CI property test: for random command sequences, rebuild is byte-equal (canonical JSON) to the live projection.
- **Templates are never mutated.** Instances record `(template_id, template_version)`; only an explicit, logged `upgradeTemplate` changes an instance.
- **Pre-release: no migrations.** There are no live campaigns before v1. The current `SCHEMA_VERSION` is 12. A schema change bumps `schema_version`; opening an older file fails with `unsupportedSchema` (`found` and `supported` on the error). The HTTP API returns that as status 409 JSON, including the WebSocket upgrade. No migrations, read-compat shims or old-campaign tests. From the first release, never delete prod data and migrations are additive. Version 12 campaigns store the World rules that ship now: participation `tag` hooks, Shield Block, and `fields.shield` with optional `bt` and `name`, plus `worldMapId`, map `parentMapId` and `linkSeq`, and `prompt`, `description`, `generationTags`, and `visibility` on maps and entities. Every event stores `actor` (`{kind:"gm"}`, `{kind:"player", pcId}`, `{kind:"ai", role}` with role `assistant` or `npc:<id>`, or `{kind:"engine"}`) and `authority`, including `gm`. A policy denial is an event with empty patches. Activity fields are open (`passthrough`), so `shieldBlock` and `shieldBlockPool` are ordinary outputs. A `tag` hook is a member of the effect `hooks` array. It is not a generation tag.

## Events
- `source ∈ engine | ai | player`. `actor` is `{kind:"gm"}`, `{kind:"player", pcId}`, `{kind:"ai", role}` (`assistant` or `npc:<id>`), or `{kind:"engine"}`. An actor `{kind:"engine"}` is a superuser and bypasses the permissions table. `authority ∈ ai < engine < player < gm < override`. The local console connection is the GM: the server stamps `{kind:"gm"}` and ignores a client-supplied actor. A policy denial is logged as event type `denial` (`visibility: "gm"`, empty patches, payload `{command, reason, detail}`). It advances the log and does not change game fields. Schema and invariant rejects are not logged.
- **Events without patches are normal:** a `/roll` (dice, `patches: []`), a chat `message` event, an attack roll (damage is a separate event).
- **Every step is one event**, `causedBy` the root event of its activity tree; inline rolls fill `dice`. A write skipped because of a pin is recorded as `skipped: [{ path, reason: "pinned", note }]` on that event.
- Rolls consume `WorldState.rng` (PCG32); every rolling event patches `["rng"]`, so fold never re-rolls. The store seeds new campaigns; tests call `seedRng`.
- **The chat pane is a view of the log** (message, dice and engine events filtered by visibility). No separate chat store.

## Authority, pins, invariants
- A player action has `authority: player`. A GM console action has `authority: gm`. Rolls and damage from an activity are `source: engine`, `causedBy` the root event. An accepted proposal runs as `{actor:{kind:"gm"}, causedBy:<propose seq>}` (`ProposalAcceptance`).
- **An override (GM only) applies its patches and fires nothing**: no steps, hooks or consequences. Override HP 0 = HP 0, nobody dies. A creature whose `dead` was removed by override stays alive at 0 HP until damaged. Policy and hard invariants still apply. The AI can't override; it proposes (ai.md). Override of queue/activity commands is rejected (use `setField` / `addEffect`).
- **Pins.** The GM can pin any field path at any time (`pin`, or `override` with `pin: true`); `pin` and `unpin` are GM-only. A pin covers the path and everything under it (`pathsConflict` prefix match in `policy.ts`, leading `fields.` stripped; pinning `fields.hp` covers `fields.hp.current`).

| Writer | Steps, hooks, consequences | Pinned path |
|---|---|---|
| `override` (GM) | none | written |
| Activity (GM or player): `strike`, `killEntity`, `addEffect`, … | yes | write skipped + note |
| Direct write (narrative commands, non-override `moveEntity`/`editNotes`) | none (validated only) | rejected `pinnedByPlayer` (resend as override) |
| Engine step or hook | yes | write skipped + note ("hp pinned, 8 damage not applied"), rest resolves |

  Engine writes go through `DraftWriter.engineSet(entityId, relPath, value, note)`. An actor `{kind:"engine"}` bypasses the permissions table, so a `setField` command from that actor writes a pinned path. `engineSet` still skips and notes.
- **Hard invariants** run after every command, override included, and only reject, never write: schema, unknown refs, map-tree cycles, carry cycles, `hp.current < 0`, `hp.temp < 0`, `fields.actions.left` outside 0..3, encounter refs. Soft clamps live in the steps (damage takes temp HP first and floors at 0; `spendActions` can't go below 0).
- **No state-scanning fix-ups.** Consequences fire on the step that caused the change, as hooks (content.md). Hooks are tolerant: they check preconditions and do nothing if they don't hold; they never "fix" overridden state.

## Rewind, undo, branch, audit
- **Rewind to X** (`rewind {toSeq}`, GM-only): (1) `VACUUM INTO` backup to `campaigns/<id>/backups/<ts>-pre-rewind-<X>.sqlite`; a failed backup aborts and leaves the log untouched; (2) one transaction: `DELETE FROM events WHERE seq > X` (cascades perceivers), delete snapshots `> X` and memories derived from deleted events; (3) rebuild from the latest snapshot ≤ X.
- **Undo** = rewind to just before the root of the latest event's tree (the latest top-level command plus everything transitively `causedBy` it). A paused, half-finished activity tree is removed whole, along with anything recorded after its root (chat, overrides, another actor's activity started during the pause). Fast path: apply `inverse_patches` in reverse and delete rows; CI checks fast path == rebuild. The backup is taken for undo too. Undoing something older is a rewind, and the UI states how many events it deletes.
- Undo/rewind are not events; no inverse events are appended. Restoring deleted history means restoring a backup file. HTTP results set `resync: true`; the WebSocket sends `{type:"resync"}`.
- **Branch** = copy the SQLite file, then rewind the copy.
- **Replay**: `fold(initial, events)` reproduces the projection because rolls are stored as faces. Re-simulation from a seed is only an engine-determinism test tool.
- **Audit**: the chat feed's "show log" toggle renders every surviving event with source, actor, authority and causedBy badges.
