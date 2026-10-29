/** A hook kind file. The runner calls the named helpers; the registry checks `kind`. */
export interface HookDef {
  kind: string;
}

export function defineHook(def: HookDef): HookDef {
  return def;
}
