/** A before-op file. `applyBefore` calls the named helpers; the registry checks `kind`. */
export interface BeforeOpDef {
  kind: string;
}

export function defineBeforeOp(def: BeforeOpDef): BeforeOpDef {
  return def;
}
