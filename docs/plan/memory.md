# Memory (Phase 2)

**The event log is the only truth. Memories are a derived, rebuildable projection tied to it.** The engine never reads memories.

## MemPalace verdict: copy the ideas, not the dependency
`MemPalace/mempalace` (MIT, Python ≥ 3.10, ~84k lines + a Rust crate, ChromaDB + local ONNX embeddings, MCP server; no JS/TS SDK; Beta, fast-moving, 853 open issues as of 2026-10) mines conversations and stores them **verbatim** as "drawers" scoped by "wings"/"rooms" metadata, retrieved by semantic search with optional keyword/temporal boosts and LLM rerank; it also has a temporal knowledge graph and per-agent diaries.
- Its headline 96.6% R@5 on LongMemEval (raw mode, reproduced) is **session-level retrieval recall**, not answer accuracy; raw mode is just verbatim text + default embeddings. Other sets are weaker (LoCoMo R@10 60.3% raw / 88.9% hybrid; MemBench R@5 80.3%). Several launch claims were retracted. Nothing measures an NPC recalling the right game fact from only its own memories.
- **Copy:** keep verbatim source text; scope search by metadata (owner / location / entity); time-bounded facts; per-agent diaries.
- **Don't depend on it:** it adds a Python + Chroma + ONNX sidecar to a TS app, and it would be a second source of truth that drifts from our log on undo/rewind (it cannot delete everything derived from events after seq X).
- Keep a `MemoryPort` interface so it can be tried later as an optional retrieval backend (M10).

## How Friends & Fables does it (public docs and patch notes)
- An AI process writes a memory every ~5 messages (compressed summary), tagged with the location and the characters involved; players can view and edit it.
- A **Plot** summary is rewritten by the GM AI every turn (it replaced summarizing the last 50–100 memories, which was full of fluff).
- Short-term: the most recent memories not covered by recent chat are always in context. Long-term: vector + text search over memories, lore titles and entity sheets, producing typed **context blocks** (instruction, memory, entity, lore, misc) that expire, newer wins when space is tight, and players can pin.
- NPC memory: each memory is tagged to the characters who "have" it; talking to an NPC pulls that NPC's latest 20 memories into a character-specific planning step.
- F&F itself says long-term semantic search is less reliable than lore/entities because of near-duplicate memories.

## Options per use
| Use | Raw event log only | Summarized blocks | Vector retrieval |
|---|---|---|---|
| Per-NPC memory (cheap model, small context) | Exact, but grows without bound; breaks after a few sessions | **Best fit:** short per-NPC memories from events it perceived; latest N always included | Rarely needed (small corpus); only past ~200 memories per NPC |
| Director / campaign | Too big after session 1 | **Plot** (rolling summary) + scene summaries | Useful later for "what happened in the mill three sessions ago"; start with tag + full-text search |
| Player journal | Perfect for facts (kills, loot, HP) rendered deterministically | AI-written session recap, player-editable | Search box only; not needed for v1 |

## Design
```ts
export interface MemoryRecord {
  id: string;
  owner: EntityId | "director" | "journal";
  text: string;                              // short prose, no numbers that duplicate fields
  sourceSeqs: [from: number, to: number];    // events it summarizes
  mapId: MapId; entities: EntityId[];        // tags (location + characters)
  kind: "episode" | "plot" | "recap" | "player";
  createdAtSeq: number; editedBy?: PlayerId; pinned: boolean;
}
```
1. **Formation:** at scene end or every N chat events, a cheap model writes one episode memory **per perceiving NPC**, seeing only events with an `event_perceivers` row for that NPC, so isolation is structural, not a matter of prompting. The director keeps a rolling `plot` (rewritten each scene) and episode memories for everything.
2. **Storage:** `memories` + `memories_fts` (FTS5) + `memory_sources(memory_id, event_seq)` in the campaign SQLite file. No vector DB at first.
3. **Retrieval, in order:** pinned memories; latest N for the owner; tag match (same map subtree, same entities present); FTS5 BM25 on the current message. Packed into a fixed token budget. Embeddings (sqlite-vec or an OpenAI-compatible local embedder) are added only when `evals/memory` shows tag + FTS misses (M10).
4. **Consistency:** a rewind or undo **deletes** every memory derived from a deleted event, in the same transaction; a memory spanning the cut is deleted too and the next formation pass rewrites it from surviving events. Memories never override fields; if they contradict, fields win.
5. **Player control:** the journal is a view (deterministic facts plus recaps). Players edit or pin a memory with `editMemory` / `pinMemory` (logged, `source: player`).

## Benefits and costs vs a plain text log
- **Benefits:** fits cheap NPC models (20 short memories instead of 50k tokens of transcript); each NPC knows only what it saw, guaranteed by data; cheaper and faster per call, flat cost as the campaign grows; old events still come back through search; players can see and fix what the AI "remembers".
- **Costs:** an extra cheap-model call per scene; summaries can drop or invent details (so they keep `sourceSeqs` and raw events stay available); retrieval sometimes misses; derived-memory deletion on rewind/undo (simple via `memory_sources`); about one milestone of work.
- The plain log stays the source for replay, audit, journal facts and rebuilding memories, so nothing is lost.
