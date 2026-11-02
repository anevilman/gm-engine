import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$activity",
  resolve: (ctx) => ctx.activityId ?? "",
});
