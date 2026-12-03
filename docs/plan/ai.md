# The assistant (Phase 2)

The human GM runs the game, combat included. The AI is an assistant: it suggests, drafts, fills in details and looks things up. The engine still owns rules, dice, numbers and state, and the AI never decides HP, rolls or legality.

All AI goes through `execute()` with `source: "ai"` and `actor: {kind:"ai", role}` (`assistant`, or `npc:<id>` for a voiced NPC). AI code lives in `packages/ai` (`assistant/`, `ports/`, `memory/`, `fakes/`), which depends on core, never the reverse. Models are local only. With no model running, and in all unit tests, fakes stand in; unit tests make no network calls.

## Role
- **The GM:** final authority (AGENTS.md hard rule 4). Pins, overrides, undo, rewind, kill, reveal, accepting and rejecting proposals. The GM controls every non-PC creature and runs combat.
- **The AI does, on request or as a suggestion:** fill in narrative details on generated structure (generators.md); draft scenes, NPCs and quests by proposing generator runs (the engine rolls); voice an NPC the GM points at; look up rules from imported ORC text and `docs/rules-questions.md`, with citations; summarize sessions and keep NPC memory (memory.md). If the GM asks, it may suggest a tactic for a creature as a proposal picked from `legalCommands`. It never runs a turn on its own.
- **The AI never:** sets a field, HP, attribute or effect; adds, edits, removes, or pins a feature; rolls dice; picks a table result or rerolls; uses `override`, `pin`, `unpin`, `undo`, `rewind`, `killEntity` or `reveal`; accepts or rejects proposals; shows GM-only information to players; writes stat numbers into notes (notes lint).

## Autonomy per area
A campaign setting, changed by a command.

| Area | Default | Allowed |
|---|---|---|
| Rules lookup | auto (read-only, reply is GM-only) | off, auto |
| Detail fill | suggest | off, suggest, auto |
| NPC voice | suggest (the GM sees the line before players do) | off, suggest, auto |
| Generator requests | suggest | off, suggest |
| Tactic suggestions | off (only when the GM asks) | off, suggest |
| Mechanical writes | never | never |

"Auto" is a campaign setting for later. The permissions table does not let an `ai` actor run those inner commands. The only AI commands are `propose` and `assistantNote`. The engine actor `{kind:"engine"}` is a superuser and bypasses `PERMISSIONS`. It is not an assistant grant.

## Approval flow
1. The AI sends `propose {items: Command[], rationale, basisSeq}`. That command writes a `propose` event (`visibility: "gm"`, payload is the command) and does not run the items. The approvals inbox and its projection are M16.
2. The GM sends `acceptProposal {proposalId, edited?: Command[]}` or `rejectProposal {proposalId, reason?}` (M16; those commands are not registered).
3. On accept, the items (the edited ones if the GM edited them) run through `execute` as `ProposalAcceptance`: `actor: {kind:"gm"}` and `causedBy` the `propose` event seq. **Dice roll at accept, never at proposal time.** A proposal only gets schema and policy checks up front, so no one can preview a roll and discard it.
4. If later events touched the same entities after `basisSeq`, accept re-checks policy and may reject with `staleProposal`.
5. Undo of an accept removes its whole tree, like any command.

## Interaction surface
An envelope whose actor is `ai` may hold only `propose` and `assistantNote`. `PERMISSIONS` enforces that. An actor `{kind:"engine"}` is a superuser and bypasses that table. Areas set to auto do not add command kinds; the inbox is M16.

| Tier | Commands / tools | Notes |
|---|---|---|
| Read-only tools (not commands, not logged) | `getSummary`, `getEntity`, `legalCommands`, `searchRules`, `searchContent`, `listTables`, `readLog` (GM view), `readMemory` | The assistant's context builders |
| Direct | `assistantNote {text, refs}` (GM-only chat line), `propose` | The only AI writes that skip approval |
| Inside a proposal | `narrate`, `say`, `whisper`, `editNotes`, `fillDetails`, `generate`, `createMap`, `editMap`, `spawnEntity`, `moveEntity` (non-participants), `startEncounter`, `endEncounter`, `startActivity` (tactic suggestion, non-PC creatures), `resolveDecision` (non-player decisions), `generateMapImage` | Policy runs again at accept |
| Auto (campaign setting, not granted yet) | `fillDetails`, `say` as the voiced NPC | Not in `PERMISSIONS`. The `ai` actor cannot run them |
| Never | `setField`, `override`, `addEffect`, `removeEffect`, `damage`, `heal`, `roll`, `pin`, `unpin`, `undo`, `rewind`, `killEntity`, `reveal`, `acceptProposal`, `rejectProposal`, `upgradeTemplate` | `useEngineAction` / `requiresGm` |

Tool JSON schemas are generated from the command zod schemas. Where the assistant needs a typed choice (which NPC, which option), the local model answers with JSON constrained to a schema of the offered ids, or the GM decides. Decision pauses (rules-engine.md) are answered by the GM; the AI may propose an answer.

## NPC voices
The GM picks an NPC and asks for a line. The call gets only that NPC's persona, its own memories (memory.md) and events where it has an `event_perceivers` row. Output is a `say` proposal for that NPC (or a direct `say` when voice is on auto).

## Ports
`ImagePort` is still TBD. `ModelPort` is the local text port the linking pass and the detail pass call. Adapters live in `packages/ai/src/ports/`. The package exports `createLmStudioPort`, `runLinkingPass`, `runDetailItem`, `ANCESTOR_TOKEN_BUDGET`, `SIBLING_TOKEN_BUDGET`, and `TAKEN_NAMES_LIMIT`. Core never imports this package.

```ts
export interface ModelPort {
  complete(call: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    schema: Record<string, unknown>;
    schemaName: string;
    temperature?: number;
    maxTokens?: number;
  }): Promise<
    | { ok: true; json: unknown; model: string; attempt: number }
    | { ok: false; code: "timeout" | "empty" | "invalid" | "transport"; detail: string; attempt: number }
  >;
}
```

The LM Studio adapter posts `{baseUrl}/v1/chat/completions` and does not load, unload, or switch models. Calls on one adapter run one at a time.

| Env | Default | Meaning |
|---|---|---|
| `LMSTUDIO_URL` | `http://127.0.0.1:1234` | Base URL, no trailing slash |
| `LMSTUDIO_MODEL` | loaded chat model from `GET /api/v0/models` | When set, that id is sent and no model list is fetched. When unset, the adapter uses the first entry with `state === "loaded"` and type `llm` or `vlm`, skipping embedding models. That choice is cached on the adapter. If the native list is unavailable or errors, it uses the first chat-capable id from `GET /v1/models` (an embedding `type` is skipped; a row with no type counts). A native list that succeeds with nothing loaded does not fall through. The adapter never loads, unloads, or switches models |
| `LMSTUDIO_TIMEOUT_MS` | `600000` | Per-request timeout. A timeout is `{ ok: false, code: "timeout" }` and is not retried |
| `LMSTUDIO_MAX_TOKENS` | `10000` | `max_tokens` on the chat body. Also `LmStudioConfig.maxTokens`. A call `maxTokens` overrides it |

No auth. The adapter sends `Authorization: Bearer lm-studio`. The body is `{ model, messages, temperature: 0.3, max_tokens, response_format: { type: "json_schema", json_schema: { name, strict: true, schema } } }` with `max_tokens` from `LMSTUDIO_MAX_TOKENS` (default 10000). Empty or schema-invalid content is retried once inside `complete()`. A timeout or transport failure is not retried. The linking pass calls `complete()` a second time when the first result is empty, invalid, a transport failure, a timeout, or not one of the candidate ids. One item is therefore at most four model requests, and that cap stays. Each failed `complete()` is one decision entry `{ attempt, kind }` where `attempt` is the pass try (1 or 2) and `kind` is `timeout`, `empty`, `invalid`, `transport`, or `candidate`. The adapter's internal retry is the same entry. `progress.error` describes a problem that is still unresolved, such as a decision the engine rejected. A later try or the seeded fallback clears it for that item. An earlier unresolved item keeps its error. Unit tests use a fake port. The adapter tests use a local mock HTTP server. Nothing in tests calls LM Studio. `startServer` builds the real port from `process.env` and does not fetch until a linking or detail call.

The linking pass asks the port for a parent, then for up to three links. It checks the JSON against the candidate ids. An invented id is a failed try (`kind: "candidate"`). After two failed tries it applies a seeded fallback flagged for review, or `flagLink` when nothing matched. Decisions are commands (`moveMap`, `addLink`, `flagLink`) with `reason`, `model`, `attempt`, and `failures`. A link is not added when that source and target are already linked. Placement is `parentMapId` or the entity location, not a link. The relation schema's type enum does not include `parent`, and the pass drops a model link of that type. The model never writes state. Fold, rewind, and rebuild never call the port: the logged command is the decision, and trims use a copy of `rng` so the campaign seed is not patched.

The detail pass asks the port for one map or non-activity entity when the GM posts `detailItem`. The strict schema is `name` (1..60) when that field is open and `description` (1..800) when the description is not GM-written or pinned. Key order is name, then description. A non-blank generated name stays until the item has a `detailReview`; a later run may replace that AI-written name and description. The item's own name is not listed under `taken_names`. GM-written (`nameFromGm`, `descriptionFromGm`) and pinned fields are never overwritten: the pass skips them and notes that on `fillDetails`. `notesLint` rejects a stat-like number (`kind: "lint"`). A returned name that is blank, has `map_` or `ent_` as a prefix token, or equals a campaign id (trimmed, case-insensitive) is `kind: "name"`. A longer name that only contains an id is kept. The check is `rejectedDetailName`. The next try says the name must be a short proper noun, never an id. A description longer than 800 characters is rejected and is not truncated. A name that matches another name (trimmed, case-insensitive) is `kind: "collision"`, retried once with those names added to `taken_names`, then left blank with `flag: "nameCollision"`. The pass does not invent a name. `fillDetails` is the logged write (`reason`, `model`, `attempt`, `failures`, `skipped`, `causedBy` the `detailItem` seq). A skip of a GM or pinned field still logs `fillDetails` and does not call the port. `detailItem` only logs the start. The same request cap applies: `complete()` at most twice per item, so at most four model requests. Temperature is 0.3. `max_tokens` is `LMSTUDIO_MAX_TOKENS` (default 10000). The model id comes from the adapter's loaded model. The user message is YAML: `item` (id, kind, tags, prompt, description), `features` (one line per feature on that item, `name: value` plus its tags; omitted when the list is empty; ancestors' features are not included), nested `ancestors` (outermost first; id, name, description, prompt; `children` is only the path to the item), `siblings` (detailed siblings only; `SIBLING_TOKEN_BUDGET` 800, characters / 4, later siblings dropped first, then descriptions cut), and `taken_names` (other written names, siblings first, then nearest ancestors' relatives, cap `TAKEN_NAMES_LIMIT` 80). Empty sections and empty fields are omitted. There is no `links` section. The detail system prompt text does not list features. Every detail call, including Redetail, uses this user message. Ancestor prompts use `ANCESTOR_TOKEN_BUDGET` (1500, characters / 4, farthest dropped first). `GET /api/campaigns/:id/detail-item` and a `detailItem` websocket frame report `{ running, id, ok?, error?, name?, description? }`. An endpoint failure stays on that record. A second start while one item is running is HTTP 409. Fold, rewind, and rebuild never call the port.

```ts
export interface ImagePort {   // local image model, contract still open
  generate(req: { prompt: string; negative?: string; width: number; height: number; seed?: number; style?: string }):
    Promise<{ bytes: Uint8Array; mime: string; model: string; seed: number }>;
}
```
- Live evals need `EVAL_LIVE=1`.
- Model output never enters state except through a validated command.

## Image maps
- A map can carry `background: { asset }` plus `gridAlign: { originX, originY, squarePx }` that the GM sets by dragging the overlay; `grid.cols` and `grid.rows` follow from the image size. Tokens sit on the overlay squares. Blocked squares (`grid.blocked`) are optional and painted by the GM. No walls or line of sight.
- `generateMapImage {mapId, prompt, width, height, seed?, style?}` is a GM command (or an AI proposal). The server calls `ImagePort` outside core, stores the bytes, and the event records only the asset hash and request. Like dice faces, the result is stored, so replay never calls the port.
- **Cache:** content-addressed files in `campaigns/<id>/assets/<sha256>.<ext>`, keyed by a hash of (model, prompt, negative, size, seed, style). The same request reuses the file. Assets referenced by the log are never deleted by undo or rewind. A GM-supplied image file goes through the same asset store.
