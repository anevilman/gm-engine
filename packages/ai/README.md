# @gm-engine/ai

Local-model passes. This package may depend on `@gm-engine/core`. Core must not depend on it. The model never supplies a number the engine trusts. Replay and rewind never call the port.

Entry: `src/index.ts`.

| Path | What it is |
| --- | --- |
| `src/ports/types.ts` | `ModelPort`, `ModelCall`, `ModelResult`. |
| `src/ports/lmstudio.ts` | LM Studio chat completions. One call at a time. Retries once on empty or invalid JSON. |
| `src/ports/model-list.ts` | Which loaded model to use when `LMSTUDIO_MODEL` is unset. |
| `src/ports/ask.ts` | `askModel`. Turns a thrown error into a transport failure. |
| `src/ports/schema.ts` | The JSON Schema subset the port checks. |
| `src/prompt/yaml.ts` | Shared compact-YAML quoting for both passes. |
| `src/linking/` | Place loose maps and entities, then add links. `runLinkingPass`. |
| `src/detail/` | Name and describe one map or entity. `runDetailItem`. |

Tests use a fake `ModelPort` or an in-process mock HTTP server. They do not call LM Studio.
