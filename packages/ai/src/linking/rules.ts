/**
 * Which links an entity may receive, chosen by its generation tags.
 * The pass looks rows up. It does not branch on a tag or a link type by name.
 * A row is not added when that source and target are already linked.
 * `parent` is not a link type. Parentage is a map id or an entity location.
 */
export interface LinkRule {
  /** The entity matches when it has any of these tags. */
  sourceTags: readonly string[];
  type: string;
  targetKind: "map" | "entity";
  /** The target matches when it has any of these tags. Empty means any of `targetKind`. */
  targetTags: readonly string[];
}

export const LINK_RULES: readonly LinkRule[] = [
  { sourceTags: ["npc"], type: "home", targetKind: "map", targetTags: ["settlement", "site"] },
  { sourceTags: ["faction"], type: "territory", targetKind: "map", targetTags: ["region", "settlement"] },
  { sourceTags: ["faction"], type: "rivalry", targetKind: "entity", targetTags: ["faction"] },
  { sourceTags: ["faction"], type: "control", targetKind: "map", targetTags: ["settlement", "site"] },
];

export function rulesForTags(tags: readonly string[]): LinkRule[] {
  return LINK_RULES.filter((rule) => rule.sourceTags.some((tag) => tags.includes(tag)));
}

/** Relationship types offered to the model. `parent` is never included. */
export function relationTypes(types: readonly string[]): string[] {
  return types.filter((type) => type !== "parent");
}
