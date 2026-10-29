import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "-$value",
  resolve: (ctx) => -(ctx.effect?.value ?? 0),
});
