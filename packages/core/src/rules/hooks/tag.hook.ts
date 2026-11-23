import { defineHook } from "../hook-def.ts";

/** Participation tags are data. `hasTag` reads them; the runner does not apply them. */
export default defineHook({ kind: "tag" });
