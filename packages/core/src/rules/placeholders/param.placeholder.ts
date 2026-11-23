import { definePlaceholder } from "../placeholder-def.ts";

/** `{ param: "<name>" }` copies that param from the step being resolved. */
export default definePlaceholder({
  kind: "{param}",
  resolve: (ctx) => {
    if (!ctx.paramName || ctx.params === undefined) {
      return undefined;
    }
    return ctx.params[ctx.paramName];
  },
});
