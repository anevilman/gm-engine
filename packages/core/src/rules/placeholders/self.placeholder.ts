import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$self",
  resolve: (ctx) => ctx.self ?? ctx.actor,
});
