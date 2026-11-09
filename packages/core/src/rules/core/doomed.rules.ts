import type { CoreRule } from "./core-rule.ts";

/** Doomed is an attribute read by die (threshold 4 − doomed); no hooks of its own. */
const doomed: CoreRule = { slug: "doomed", hooks: [] };
export default doomed;
