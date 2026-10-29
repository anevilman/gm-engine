import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$remaining",
  resolve: (ctx) => ctx.remaining ?? 0,
});
