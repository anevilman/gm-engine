import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$parent",
  resolve: (ctx) => ctx.parentId ?? "",
});
