import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$target",
  resolve: (ctx) => ctx.target ?? "",
});
