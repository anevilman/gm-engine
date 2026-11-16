export const RING_HOOKS = [
  { kind: "modifier", reach: "carrier", mod: { slug: "ring-ward", type: "item", selector: "ac", value: 1 } },
];

export const GROUND_HOOKS = [
  { kind: "modifier", reach: "map", mod: { slug: "blessed-ground", type: "status", selector: "all-checks", value: 1 } },
];

export const AURA_HOOKS = [
  { kind: "modifier", reach: "aura", mod: { slug: "courage", type: "status", selector: "will", value: 1 } },
];
