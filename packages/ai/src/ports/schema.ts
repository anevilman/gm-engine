/**
 * The subset of JSON Schema the model port sends: object, array, string, enum,
 * required, additionalProperties false, minLength, maxLength, maxItems.
 */
export function matchesJsonSchema(schema: unknown, value: unknown): boolean {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return false;
  }
  const node = schema as Record<string, unknown>;
  const type = node["type"];
  if (type === "string") {
    if (typeof value !== "string") {
      return false;
    }
    if (typeof node["minLength"] === "number" && value.length < node["minLength"]) {
      return false;
    }
    if (typeof node["maxLength"] === "number" && value.length > node["maxLength"]) {
      return false;
    }
  } else if (type === "array") {
    if (!Array.isArray(value)) {
      return false;
    }
    if (typeof node["maxItems"] === "number" && value.length > node["maxItems"]) {
      return false;
    }
    if (node["items"] !== undefined && !value.every((item) => matchesJsonSchema(node["items"], item))) {
      return false;
    }
  } else if (type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const record = value as Record<string, unknown>;
    const props = (node["properties"] ?? {}) as Record<string, unknown>;
    const required = Array.isArray(node["required"]) ? (node["required"] as unknown[]) : [];
    for (const key of required) {
      if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(record, key)) {
        return false;
      }
    }
    if (node["additionalProperties"] === false) {
      for (const key of Object.keys(record)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) {
          return false;
        }
      }
    }
    for (const [key, child] of Object.entries(props)) {
      if (Object.prototype.hasOwnProperty.call(record, key) && !matchesJsonSchema(child, record[key])) {
        return false;
      }
    }
  } else if (type !== undefined) {
    return false;
  }
  if (Array.isArray(node["enum"]) && !node["enum"].some((item) => item === value)) {
    return false;
  }
  return type !== undefined || Array.isArray(node["enum"]);
}
