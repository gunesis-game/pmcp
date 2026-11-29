/** Conservative admission profile for untrusted JSON Schema 2020-12 objects.
 * The external validator remains responsible for instance validation.
 */
export class SchemaAdmission {
  admit(schema: unknown): Record<string, unknown> {
    const seen = new Set<object>();
    let nodes = 0;
    const inspect = (value: unknown, depth: number): void => {
      if (++nodes > 1024 || depth > 24) throw new Error("Schema complexity limit exceeded.");
      if (value === null || typeof value === "boolean") return;
      if (typeof value === "string") {
        if (value.length > 8192) throw new Error("Schema string limit exceeded.");
        return;
      }
      if (typeof value === "number" && Number.isFinite(value)) return;
      if (typeof value !== "object" || seen.has(value)) throw new Error("Schema must be a JSON tree.");
      seen.add(value);
      if (Array.isArray(value)) {
        if (value.length > 64) throw new Error("Schema array limit exceeded.");
        for (const item of value) inspect(item, depth + 1);
      } else {
        if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error("Schema must be plain JSON.");
        const entries = Object.entries(value);
        if (entries.length > 64) throw new Error("Schema object limit exceeded.");
        for (const [key, item] of entries) {
          if (key.length > 256 || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Unsafe schema key.");
          inspect(item, depth + 1);
        }
      }
    };
    inspect(schema, 0);
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("Schema must be an object.");
    const root = schema as Record<string, unknown>;
    if (new TextEncoder().encode(JSON.stringify(root)).length > 16384) throw new Error("Schema exceeds 16384 UTF-8 bytes.");
    // Deliberately narrow initial profile: no user regex, format, dynamic scope,
    // recursive references or branching combinators. Do not silently ignore keywords.
    const scalar = new Set(["title","description","type","enum","const","minimum","maximum","exclusiveMinimum",
      "exclusiveMaximum","multipleOf","minLength","maxLength","minItems","maxItems","uniqueItems",
      "minProperties","maxProperties","required"]);
    const single = new Set(["items","additionalProperties"]);
    const maps = new Set(["properties","$defs"]);
    const active = new Set<object>();
    let expanded = 0;
    const visit = (node: unknown, depth: number): void => {
      if (++expanded > 256 || depth > 16) throw new Error("Expanded schema complexity limit exceeded.");
      if (typeof node === "boolean") return;
      if (!node || typeof node !== "object" || Array.isArray(node) || active.has(node)) throw new Error("Invalid or recursive schema.");
      active.add(node);
      for (const [key, value] of Object.entries(node)) {
        if (key === "$schema" && node === root && value === "https://json-schema.org/draft/2020-12/schema") continue;
        if (key === "$ref") {
          if (typeof value !== "string" || !/^#\/\$defs\/[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error("Only local definition references are supported.");
          const defs = root.$defs;
          const name = value.slice(8);
          if (!defs || typeof defs !== "object" || Array.isArray(defs) || !Object.hasOwn(defs, name)) throw new Error("Unresolved schema reference.");
          visit((defs as Record<string, unknown>)[name], depth + 1);
        } else if (maps.has(key)) {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid schema map.");
          for (const child of Object.values(value)) visit(child, depth + 1);
        } else if (single.has(key)) {
          visit(value, depth + 1);
        } else if (key === "prefixItems") {
          if (!Array.isArray(value) || !value.length) throw new Error("Invalid prefixItems.");
          for (const child of value) visit(child, depth + 1);
        } else if (!scalar.has(key)) {
          throw new Error("Unsupported custom schema keyword.");
        } else {
          // Check keyword shapes, not instance semantics.
          if (["title","description"].includes(key) && typeof value !== "string") throw new Error("Invalid schema annotation.");
          if (key === "type") {
            const types = Array.isArray(value) ? value : [value];
            if (!types.length || new Set(types).size !== types.length || types.some(t => !["object","array","string","number","integer","boolean","null"].includes(t))) throw new Error("Invalid schema type.");
          }
          if (key === "required" && (!Array.isArray(value) || value.some(v => typeof v !== "string") || new Set(value).size !== value.length)) throw new Error("Invalid required list.");
          if (key === "enum" && (!Array.isArray(value) || !value.length)) throw new Error("Invalid enum.");
          if (key === "uniqueItems" && typeof value !== "boolean") throw new Error("Invalid uniqueItems.");
          if (/^(min|max)(Length|Items|Properties)$/.test(key) && (!Number.isSafeInteger(value) || (value as number) < 0)) throw new Error("Invalid schema bound.");
          if (["minimum","maximum","exclusiveMinimum","exclusiveMaximum","multipleOf"].includes(key) &&
              (typeof value !== "number" || !Number.isFinite(value) || (key === "multipleOf" && value <= 0))) throw new Error("Invalid numeric bound.");
        }
      }
      active.delete(node);
    };
    visit(root, 0);
    return structuredClone(root);
  }
}
