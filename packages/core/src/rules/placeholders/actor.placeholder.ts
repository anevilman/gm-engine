import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$actor",
  resolve: (ctx) => ctx.actor,
});
