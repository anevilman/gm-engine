import { defineHook } from "../hook-def.ts";

/** Modifier hooks are applied by `effective()`. This file registers the kind. */
export default defineHook({ kind: "modifier" });
