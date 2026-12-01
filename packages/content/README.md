# @gm-engine/content

ORC import and shipped tables. Do not hand-edit `data/templates.json` or `generators/embedded.json`. Fix the importer or the YAML, then regenerate.

| Path | What it is |
| --- | --- |
| `src/index.ts` | Denylist, lore strip, ORC gate. |
| `src/import-foundry.ts` | Foundry document to template. `bun run --filter @gm-engine/content import`. |
| `src/rule-elements.ts` | Foundry rule elements and creature IWR lists, mapped to hooks. |
| `src/check-import.ts` | `bun run check:import`. Uses the committed slices, not a Foundry clone. |
| `src/check-denylist.ts` | `bun run check:denylist`. |
| `data/templates.json` | Importer output. |
| `data/hand-authored.json` | Rows the importer does not own (the level-1 fighter). |
| `generators/*.yaml` | Shipped random tables. |
| `generators/embedded.json` | Generated catalog. `bun run gen:generators`. |
| `reserved-denylist.txt` | Terms that must not ship. |
