import defaultSchema from "../../schemas/default-rule-v1.schema.json" with { type: "json" };
import { SchemaValidator } from "./SchemaValidator.ts";
import { SchemaAdmission } from "./SchemaAdmission.ts";

/** Applies the real built-in rule schema. Custom schemas must pass the conservative admission profile. */
export class RuleValidator {
  readonly #default = new SchemaValidator(defaultSchema);

  validateCustom(schema: unknown, payload: unknown) {
    // Public custom payloads are decoded JSON objects, not arbitrary JS values.
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Rule payload must be a JSON object.");
    const json = JSON.stringify(payload);
    if (new TextEncoder().encode(json).length > 2048) throw new Error("Rule payload exceeds 2048 UTF-8 bytes.");
    const admitted = new SchemaAdmission().admit(schema);
    return new SchemaValidator(admitted).validate(JSON.parse(json));
  }

  validateDefault(payload: unknown) {
    return this.#default.validate(payload);
  }

  decodeDefault(condition: string, directive: string, severity: string) {
    const payload = { condition, directive, severity };
    const result = this.validateDefault(payload);
    if (!result.valid) throw new Error("Rule requires nonblank Condition, a directive body, and Severity required or recommended.");
    // The built-in fields already use canonical sorted key order.
    const json = JSON.stringify(payload);
    if (new TextEncoder().encode(json).length > 2048) throw new Error("Rule payload exceeds 2048 UTF-8 bytes.");
    return { payload, json };
  }
}
