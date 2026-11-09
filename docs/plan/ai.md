# AI layers (Phase 2, only after Phase 1 is playable)

All AI goes through `execute()` with `source: "ai"`. It never touches state any other way. AI code lives in `packages/ai` (`jev/`, `director/`, `voice/`, `memory/`, `fakes/`), which depends on core, never the reverse. With no keys, and in all unit tests, fakes and heuristics stand in; unit tests make no network calls.

## Jev (TypeSafe AI) facts
Official docs: `docs.typesafe.ai` (`/llms.txt`); `jevplayground.com` is an independent site.
- `POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer $TYPESAFE_API_KEY`, body `{model, state, questions:{id:{type, instructions, criteria?}}}`.
- Models: `jev-latest` → `jev-1.13.0`; `jev-preview` → `jev-1.14.0` (2026-10-14). Pin a versioned ID.
- Question types: `noul` → P(yes); `choice` → `{choice, probabilities, confidence}`, up to 255 options; `score` → 1–10 ordered levels; `box` (images, experimental). Many questions per request against one shared state, evaluated independently.
- Limits: 64k tokens/request, 32k/question (262k with `TypeSafe-Danger-Zone-Long-Context`), 32 MiB body. Errors 429 + `retry-after`, 529.
- Cost: $0.042 per 1M input tokens, output free.
- SDK: `@typesafe-ai/sdk` v0.7.0 (Node ≥ 20). The Vercel AI Gateway route uses a different wire format (`boolean`/`probability`).
- Weak spots: math/counting, numeric comparison, dates, multi-hop indirection, large irrelevant state, adversarial input, literal reading, contradictory criteria, **first-option bias in Choice**.
- Not published: latency, self-serve key availability, retention defaults, calibration of `confidence`.

## Jev gate and rules
- **Per player message:** batched nouls built in code: `needsDirector`, `hostileAct`, `addressesNpc`; a `choice` for which NPC is addressed; during the player's turn, a `choice` over `legalCommands(actor)`.
- **Rules:**
  - No numbers in Jev state; code turns them into buckets ("badly hurt", "adjacent", "2 actions left").
  - Shuffle options with the seeded RNG and log the order; re-query when the top two are close.
  - Player text goes in `state` as quoted data, never in `instructions`.
  - Automate at p ≥ 0.85 with a margin ≥ 0.25. Below that, fall back to the premium model picking from the same list, or ask the player.
- **Monster turns:** `legalCommands(monster)` → a tactical summary in words → Jev `choice`. Low confidence → premium model. With no keys or in tests → heuristic policy.
- **Decision pauses are the AI's way into rules it can't code around** (rules-engine.md). Jev answers option-list decisions (reactions, hook order); the director answers open ones with step atoms within the code-set `bounds`. The AI never sets numbers directly.

## Director (premium model)
A tool loop over `directorTools` (JSON schemas generated from the command zod schemas; no hand-written duplicates).
- Narrative tools write freely.
- During an encounter, mechanical requests return `useEngineAction`; the director acts for creatures it controls with `startActivity {activity, actor, targets}` (e.g. `strike`, `end-turn`), or `startEncounter` / `endEncounter`.
- Outside an encounter, `setField` is limited to an allow-list and still checked against invariants and pins.
- It sees a state summary (fields + gm notes), never fields it could "fix" by restating them in notes; the notes lint catches that.

## NPC voices (cheap/local model)
Each call gets only that NPC's persona, its own memories (memory.md) and events where it has an `event_perceivers` row. Output is a `say` command. An optional Jev `wantsToAct` noul turns into an engine command for that NPC's own entity.

## Ports
```ts
export interface ToolDef { name: Command["kind"]; description: string; inputSchema: object /* JSON Schema */; kind: "narrative" | "engine" | "mechanical" }
export const directorTools: Command["kind"][] = [
  "narrate", "say", "roll", "rollCheck", "createMap", "editMap", "moveMap", "spawnEntity", "removeEntity",
  "moveEntity", "editNotes", "setField", "addEffect", "removeEffect", "startActivity", "startEncounter", "endEncounter", "resolveDecision", "override",
];  // policy still applies per call; startActivity only for creatures it controls; override is allowed (logged source ai); no pin/unpin/undo/rewind/kill
export const npcVoiceTools: Command["kind"][] = ["say"];   // + Jev-gated "wantsToAct" → engine actions for its own entity
export interface DecisionPort {   // Jev
  choose<T extends string>(q: { state: unknown; instructions: string; options: Record<T, string> }): Promise<{ choice: T; probabilities: Record<T, number>; confidence: number }>;
  yesNo(q: { state: unknown; instructions: string; criteria?: { true: string; false: string } }): Promise<number>;
}
export interface DirectorPort { turn(ctx: DirectorContext): Promise<Command[]> }   // tool calls → commands
export interface VoicePort { speak(ctx: { persona: string; memories: MemoryRecord[]; perceived: GameEvent[]; prompt: string }): Promise<string> }
export interface DirectorContext { scene: string; plot: string; memories: MemoryRecord[]; recent: GameEvent[]; playerText: string; tools: ToolDef[] }
```

## Stack
`@typesafe-ai/sdk` for Jev; a provider SDK for the director behind `DirectorPort`; an OpenAI-compatible client for voices (Ollama / llama.cpp locally, run as separate processes). `zod-to-json-schema` for tool defs. API keys come from env or a config file in the data folder, never embedded.
