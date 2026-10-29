import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$damageType",
  resolve: (ctx) => ctx.damageType ?? "untyped",
});
