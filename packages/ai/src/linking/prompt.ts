import type { WorldState } from "@gm-engine/core";
import type { CandidateView } from "./candidates.ts";

const PLACEMENT_SYSTEM = [
  "You choose a parent map for one existing loose place or creature.",
  "Reply with JSON only, matching the schema.",
  "Never invent ids or names. parentId must be one of the candidate ids.",
  "reason is one sentence under 200 characters.",
].join(" ");

const RELATION_SYSTEM = [
  "You add relationships between things that already exist.",
  "Reply with JSON only, matching the schema.",
  "links has at most 3 items. Never invent ids or names.",
  "type and targetId must come from the schema enums.",
  "Each reason is under 200 characters.",
  "Use an empty links array when nothing fits.",
].join(" ");

export function placementMessages(state: WorldState, item: CandidateView, candidates: CandidateView[]): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: PLACEMENT_SYSTEM },
    { role: "user", content: userYaml(state, item, candidates) },
  ];
}

export function relationMessages(state: WorldState, item: CandidateView, candidates: CandidateView[]): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: RELATION_SYSTEM },
    { role: "user", content: userYaml(state, item, candidates) },
  ];
}

export function placementSchema(ids: readonly string[]): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["parentId", "reason"],
    properties: {
      parentId: { type: "string", enum: [...ids] },
      reason: { type: "string", maxLength: 200 },
    },
  };
}

export function relationSchema(types: readonly string[], ids: readonly string[]): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["links"],
    properties: {
      links: {
        type: "array",
        maxItems: 3,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["type", "targetId", "reason"],
          properties: {
            type: { type: "string", enum: [...types] },
            targetId: { type: "string", enum: [...ids] },
            reason: { type: "string", maxLength: 200 },
          },
        },
      },
    },
  };
}

function userYaml(state: WorldState, item: CandidateView, candidates: CandidateView[]): string {
  const lines: string[] = [];
  const rootPrompt = state.maps[state.worldMapId]?.prompt?.trim();
  if (rootPrompt) {
    lines.push("world:");
    lines.push(`  prompt: ${yamlScalar(rootPrompt)}`);
  }
  lines.push("item:");
  lines.push(...blockFields(item).map((line) => `  ${line}`));
  if (candidates.length > 0) {
    lines.push("candidates:");
    for (const candidate of candidates) {
      const fields = blockFields(candidate);
      fields.forEach((field, index) => {
        lines.push(index === 0 ? `  - ${field}` : `    ${field}`);
      });
    }
  }
  return lines.join("\n");
}

function blockFields(view: CandidateView): string[] {
  const lines = [`id: ${yamlScalar(view.id)}`, `kind: ${view.kind}`];
  if (view.tags.length > 0) {
    lines.push(`tags: [${view.tags.join(", ")}]`);
  }
  if (view.types && view.types.length > 0) {
    lines.push(`types: [${view.types.join(", ")}]`);
  }
  if (view.parentId) {
    lines.push(`parent: ${yamlScalar(view.parentId)}`);
  }
  if (view.name) {
    lines.push(`name: ${yamlScalar(view.name)}`);
  }
  if (view.description) {
    lines.push(`description: ${yamlScalar(view.description)}`);
  }
  if (view.prompt) {
    lines.push(`prompt: ${yamlScalar(view.prompt)}`);
  }
  return lines;
}

function yamlScalar(value: string): string {
  if (value === "" || /[:#\n[\]{}&*!|>'"%@`,]/.test(value) || value !== value.trim()) {
    return JSON.stringify(value);
  }
  return value;
}
