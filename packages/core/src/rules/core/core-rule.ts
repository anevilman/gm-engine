import type { Hook } from "../../types.ts";

export interface CoreRule {
  slug: string;
  hooks: Hook[];
}
