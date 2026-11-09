import type { CoreRule } from "./core-rule.ts";

/** Wounded is an attribute read by startDying; no hooks of its own. */
const wounded: CoreRule = { slug: "wounded", hooks: [] };
export default wounded;
