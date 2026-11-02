import { defineActivity } from "../../../../rules/activity-def.ts";
import type { ActivityKind } from "../../../../types.ts";

export default defineActivity({
  kind: "fixture-activity" as ActivityKind,
  run: () => ({ done: true }),
});
