# Commands

Commands are the single API for players, CLI, UI and AI. Every command has a zod schema, a JSON-schema export (the future AI tool definition), a handler (`commands/<kind>.command.ts`, `defineCommand`), and a policy entry. The same object is a slash command, a UI button payload, a CLI line, and in Phase 2 an assistant tool inside a proposal.

```ts
interface CommandEnvelope { cmdId: CmdId; source: Source; actor: Actor; expectedVersion?: number; causedBy?: number; command: Command }
type Actor = { kind: "gm" } | { kind: "player"; pcId: EntityId } | { kind: "ai"; role: "assistant" | `npc:${string}` } | { kind: "engine" }
type CommandResult = { ok: true; events: GameEvent[]; resync?: true } | { ok: false; reason: RejectReason; detail: string; denial?: GameEvent };
```
`source` and `actor` travel in the envelope, never inside the command payload. The server sets `actor` from the connection. A client-supplied actor is ignored. The local console (HTTP and WebSocket) is the GM, so those routes stamp `{kind:"gm"}` and still require `source: "player"`. HTTP: `POST /api/campaigns/:id/commands` with `{cmdId, source:"player", visibility:"all", command:{kind:...}}`. `POST /api/campaigns/:id/slash {text, playerId}` parses in core and executes as the GM; `playerId` is not the actor. `RejectReason` is the closed list in `types.ts` (`schema`, `unknownRef`, `mapCycle`, `staleVersion`, `pinnedByPlayer`, `useEngineAction`, `requiresOverride`, `notPermitted`, `invariant`, `backupFailed`, `actionPending`, `noPendingAction`, `badDecision`, `depthLimit`, `notYourTurn`, `outOfReach`). Opening an older campaign file is a store error, `unsupportedSchema`, not a command reject. Campaign HTTP routes, including the `/ws` upgrade, answer that with status 409 and `{ ok: false, reason: "unsupportedSchema", found, supported }`. A socket that is already open receives `{ type: "error", reason, found, supported }`. Listing campaign files does not open them.

## Command groups
| Group | Commands | Kind | GM | Player | AI (ai.md) |
|---|---|---|---|---|---|
| Chat | `say`, `narrate`, `whisper` (planned) | narrative | ✓ | `say` only | proposal; `say` as a voiced NPC when voice is auto |
| Dice | `roll {formula, label?, visibility}` | engine | ✓ | ✓ | ✗ |
| Checks | `rollCheck {entity, stat, dc?}` | engine | ✓ | own PC | ✗ |
| Maps | `createMap` (parent optional; `generated` forces `visibility: "gm"`), `editMap` (name, grid, blocked squares, prompt, description, generation tags; setting `name` also sets `nameFromGm`), `moveMap` (reparent; rejects the campaign root and cycles; optional `reason`, `model`, `attempt`, `fallback`, and `failures` record a linking placement and clear `unplaced`), `setWorldMap` | narrative | ✓ | ✗ | proposal (`createMap`, `editMap`) |
| Entities | `spawnEntity {templateId or freeform}`, `removeEntity`, `moveEntity {to: Location}` | narrative | ✓ | ✗ | proposal (`spawnEntity`; `moveEntity` for non-participants) |
| Notes | `editNotes {entity, which: public/gm/persona, text}` | narrative | ✓ | ✗ | proposal |
| Fields | `setField {entity, path, value}` | mechanical | ✓ (as override; no rules fire) | ✗ | ✗ |
| Effects | `addEffect {target, effect}`, `removeEffect {target, effectId}` | engine (command-owned activity: hooks run) | ✓ | ✗ | ✗ |
| Damage | `damage {target, formula or amount, type?, nonlethal?}`, `heal {target, formula or amount}` | engine (command-owned activity) | ✓ | ✗ | ✗ |
| Decisions | `resolveDecision {rootSeq, decisionId, answer}`, `cancelAction {activityId}` | engine | ✓ | own PC's decisions and reactions | proposal (`resolveDecision`, non-player decisions) |
| Encounter | `startEncounter {mapId, participants}`, `endEncounter` | engine | ✓ | ✗ | proposal |
| Actions | `startActivity {activity, actor, targets}`; kinds `strike`, `power-attack`, `raise-a-shield`, `start-turn`, `end-turn`, `stride`, `step`, `crawl`, `stand`, `drop-prone`, `goblin-scuttle`, `recovery-check` (+ stretch `demoralize`, `trip`) | engine | ✓ any creature | own PC | proposal (tactic suggestion when the GM asks) |
| Override | `override {inner: Command, pin?}` (applies patches, fires no rules, writes pinned paths) | override | ✓ | ✗ | ✗ |
| Authority | `pin`, `unpin`, `killEntity`, `undo`, `rewind {toSeq}`, `upgradeTemplate`, `reveal` | override | ✓ | ✗ | ✗ |
| Assistant | `propose`, `assistantNote` (inbox `acceptProposal` / `rejectProposal` is M16) | narrative | accept / reject later | ✗ | `propose`, `assistantNote` |
| Generators | `runGenerator {generatorId, parentMapId?}` (GM; does not change `worldMapId`). `createWorld {generatorId, seed?}` (GM; world generators only; sets `worldMapId`). Catalog is `ExecuteOptions.generators`. Slash is `/createWorld <generatorId> [seed]`. `regenerate` and `generateMapImage` are later milestones | engine | ✓ | ✗ | ✗ |
| Features | `addFeature {id, name, value, tags?}` (GM; assigns `fea_<n>` and sets `pinned`). `editFeature {id, featureId, name?, value?, tags?}` (GM; needs a name, value, or tags; a value edit sets `pinned`). `removeFeature {id, featureId}` (GM). `pinFeature {id, featureId}` (GM). `rerollHost {id}` (GM; keeps pinned features, drops the rest, and re-rolls the host's source entry's attribute runs; child maps and entities stay; needs the generator catalog). Slash: `/addFeature <id> <name> <value> [tags]`, `/editFeature <id> <featureId> <value>`, `/removeFeature <id> <featureId>`, `/pinFeature <id> <featureId>`, `/rerollHost <id>`. The AI never writes features | engine | ✓ | ✗ | ✗ |
| Linking | `linkWorld` (GM; logs the start and does not call a model). `addLink {sourceId, type?, targetId, reason, placement?, fallback?, model?, attempt?, failures?}` (GM; a relationship appends a `links` row and requires `type`, which must not be `parent`; `placement: true` moves the entity onto a map, clears `unplaced`, and does not append a link). `flagLink {id, flag: "noCandidate", reason}` (GM; sets `linkReview` and leaves the item loose). Slash: `/linkWorld`, `/addLink <sourceId> <type> <targetId> <reason>`, `/flagLink <id> <reason>`. The live server starts the pass after a successful `linkWorld` and applies each decision as `source: "engine"`, `actor: {kind: "engine"}`, `causedBy` that event. A second `linkWorld` while that job runs is HTTP 409 `{ ok: false, reason: "invariant", detail: "linking already running" }`. `GET /api/campaigns/:id/linking` returns `{ running, done, total, error? }`. The websocket sends `{ type: "linking", running, done, total, error? }`. Replay of `linkWorld` does not start the job | narrative | ✓ | ✗ | ✗ |
| Detail | `detailItem {id}` (GM; logs the start of one map or non-activity entity and does not call a model). `fillDetails {id, name?, description?, reason, model?, attempt?, failures?, flag?: "nameCollision", skipped?}` (GM; writes `name` and `description` only when those fields are open; a description may replace existing text and is at most 800 characters). Slash: `/detailItem <id>`, `/fillDetails <id> <reason>`. The live server starts that item after a successful `detailItem` and applies the decision as `source: "engine"`, `actor: {kind: "engine"}`, `causedBy` that event. A second detail start while that job runs is HTTP 409 `{ ok: false, reason: "invariant", detail: "detail already running" }`. `GET /api/campaigns/:id/detail-item` returns `{ running, id?, ok?, error?, name?, description? }`. The websocket sends `{ type: "detailItem", running, id?, ok?, error?, name?, description? }`. Replay of `detailItem` does not start the job. A name that collides or a stat-like number is `invariant`. A blank name, a `map_` or `ent_` prefix token, or a name equal to a campaign id is rejected by `rejectedDetailName` and is not written. A longer name that only contains an id is allowed | narrative | ✓ | ✗ | ✗ |

Activity kinds are not command kinds. There are no `castSpell`, `raiseShield`, `startTurn` or `endTurn` command kinds; such payloads are rejected `schema`. `upgradeTemplate` is GM-only in the authority list and is not a command yet.

## Policy
`policy(state, source, actor, cmd) → allow | deny(reason) | requireOverride` is the single gate. `execute` calls it once, after the envelope parses and before the handler. `PERMISSIONS` maps every command kind to allowed actor kinds (`gm`, `player`, `ai`), named scope checks (`ownsTarget`, `isOwnTurn`, `notPinned`, `ownsDecision`, `needsPending`, `needsCancelTarget`, `gmRequiresOverride`), and `overrideApplies`. `engine` is not a row actor. An actor `{kind:"engine"}` is a superuser: `policy()` allows it without a table lookup or scope checks. `revealedOnly` is registered and is on no row; visibility stays a read-side filter. The dispatcher looks each scope name up in `SCOPE_CHECKS` and reads `overrideApplies` from the row. It does not branch on command names. An actor kind missing from the row is `notPermitted`. The first scope that does not allow wins. A denial is not applied: the result carries the reason and a `denial` event (empty patches, `visibility: "gm"`, payload `{command, reason, detail}`). The store appends that event, so the log and the Debug trace show it. Schema and invariant rejects are not denial events.

Players may `say`, `roll`, `rollCheck` (own PC), `startActivity` (own PC, and `isOwnTurn` when the encounter includes them), and `resolveDecision` for their own PC. A GM `setField` is `requireOverride` (`gmRequiresOverride`) and the UI confirms it ("you're changing the rules"). A player `setField` is `notPermitted`. The AI may only `propose` and `assistantNote`. `overrideApplies` is false for `say`, `narrate`, `roll`, `rollCheck`, `startActivity`, `damage`, `resolveDecision`, and `cancelAction`. The override handler reads that flag and rejects those inners. Every other row sets it true. `setField` keeps `gmRequiresOverride`.

`propose` writes a `propose` event and does not run its items. An accepted proposal, when the inbox exists, runs as the GM with `causedBy` set to that event's seq (`ProposalAcceptance`: `{actor:{kind:"gm"}, causedBy:number}`). Undo of that accept walks `causedBy`, so the proposal event is the tree root. Authority, pins and invariants: state.md. `startActivity` still rejects with `actionPending` in the handler when that creature already has an unfinished top-level activity.

## Slash commands
**One name per command:** the slash name is the command's registered kind, matched case-insensitively (`/spawnEntity`, `/startActivity`, `/STARTACTIVITY`, `/resolveDecision`, `/rollCheck`, …, every kind in `COMMAND_KINDS`). `buildRegistry` rejects two kinds that differ only by case. **There are no aliases** and no other slash names.

**Parsing lives in the command file:**
```ts
export default defineCommand({
  kind: "rollCheck",
  slash: {
    usage: "/rollCheck <entity> <stat> [dc N]",
    parse: (tokens, state) => /* { ok: true, command } | { ok: false, detail } */,
  },
  run: (ctx) => { /* … */ },
  // steps?: (a, step) => …   command-owned activity (activities.md)
});
```
- **Default parser** (no `slash.parse`): derived from the zod schema. Positional tokens fill top-level fields in declaration order (excluding `kind`); entity/map id fields accept an id or a unique case-insensitive name; `key=value` sets a field by name; a token starting with `[` or `{` is parsed as JSON for that field. With no `slash.usage`, usage is generated from the schema (`/moveEntity <id> <to>`).
- **JSON form:** `/<kind> {json}` (one JSON object as the whole argument) is always accepted: the payload without `kind`, validated by the same schema. Complex payloads (`/override`, freeform `/spawnEntity`) are always reachable.
- **`commands/slash.ts`** only tokenizes (quotes kept), looks up the lowercase name in the registry, handles the JSON form, and calls the command's parser. An unknown name returns `unknown command /<name>` with the registered names; bad args return that command's usage. Nothing executes on failure.
- **Reachability test:** for every kind in `COMMAND_KINDS`, `/<kind>` with changed case resolves to it and a sample payload round-trips through the JSON form.

## Argument shapes
- `/startActivity <activityKind> <actor> <targets...>`: `/startActivity strike fighter goblin`, `/startActivity raise-a-shield fighter`, `/startActivity end-turn fighter`.
- `/resolveDecision <answer> [rootSeq=N] [decisionId=X]`: `<answer>` is an option id (`use`, `decline`, any `decision.options` id) or a JSON **array** of step atoms. `rootSeq`/`decisionId` default to the paused decision; a mismatch is rejected `badDecision` (stale prompt guard). A JSON object is always the full payload, so a single step atom must be wrapped in an array.
- `/cancelAction [activityId]`, defaulting to the paused activity.
- `/killEntity <entity>`.
- `/rollCheck <entity> <stat> [dc N]`; `/addEffect <bearer> <slug> [value]`; `/removeEffect <bearer> <effectId|slug>`; bearers by id or unique name.
- `/damage <target> <formula|N> [type] [nonlethal]`; `/heal <target> <formula|N>`; `/roll <formula> [label]`; `/pin <entity> <path>`; `/unpin <entity> <path>`. `/heal` rejects unless exactly one of formula or amount is set.

## `legalCommands`
`legalCommands(state, actorId)` (core, pure) returns the activities that actor can start now, as serializable `{ kind: "startActivity", activity, label, actor, targetSets, params?, cost?, needs? }` rows the UI posts as `startActivity`. End Turn is the `end-turn` activity (`offer: true`). On the current creature's turn the list is Strike (one row per weapon, plus a nonlethal row for each melee weapon that lacks the trait), Stride, Step, Crawl only while prone and Speed is at least 10 feet, Stand only while prone, Drop Prone only while not prone, Raise a Shield when the creature has a shield, and End Turn. Reactions appear only as decision cards. Target activities list living creatures that pass `prepareActivity` (the same gate `execute` uses, including `forbid` before-hooks); stride, step, and crawl return `{ needs: "square" }`. Free and command-owned activities are omitted unless `offer` is set. `turnBound` activities are omitted off-turn. `GET /api/campaigns/:id/legal?actor=` exposes it. A property test posts every offered command through `execute`, including the prone case.

## Clients
The debug page, the CLI and server/API tests send canonical payloads (`startActivity`, `resolveDecision`, `cancelAction`) or canonical slash text, through the same registry parser.

The play UI WebSocket also carries a per-connection debug preference. The client sends `{ type: "debug", enabled: boolean }`. That message does not enter `execute` and does not change rules or the campaign. When at least one connection on the campaign has debug enabled, the server builds an engine trace for each command and sends `{ type: "trace", commandId, source, ok, entries }` only to those connections, after the command result and the `events` or `resync` frame. Other connections stay on the event stream. The trace is not written to the event log.

## Adding a command kind
Add `commands/<kind>.command.ts` (handler, optional `slash`, optional `steps`), the schema in `commands/schemas.ts`, the kind in the `Command` union and `COMMAND_KINDS`, a `PERMISSIONS` row (`actors`, `scopes`, `overrideApplies`), then `bun run gen:registry`. A registered kind with no row fails the permissions matrix test.
