import defaultSchema from "../../schemas/default-rule-v1.schema.json" with { type: "json" };
import { SchemaValidator } from "./SchemaValidator.ts";
import { SchemaAdmission } from "./SchemaAdmission.ts";
import { StrictJson } from "./StrictJson.ts";

/** Applies the real built-in rule schema. Custom schemas must pass the conservative admission profile. */
export class RuleValidator {
  readonly #json = new StrictJson();
  readonly #default = new SchemaValidator(defaultSchema);

  validateCustom(schema: unknown, payload: unknown) {
    // Public custom payloads are decoded JSON objects, not arbitrary JS values.
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Rule payload must be a JSON object.");
    const json = this.#json.encode(payload, 2048);
    const admitted = new SchemaAdmission().admit(this.#json.decode(this.#json.encode(schema, 16384), 16384));
    return new SchemaValidator(admitted).validate(JSON.parse(json));
  }

  decodeCustom(schemaSource: string, payloadSource: string) {
    const schema = this.#json.decode(schemaSource);
    const payload = this.#json.decode(payloadSource);
    const result = this.validateCustom(schema, payload);
    if (!result.valid) throw new Error("Rule payload does not satisfy its schema.");
    return { schema, payload, schemaJson: this.#json.encode(schema, 16384), json: this.#json.encode(payload, 2048) };
  }

  decodeDefaultJson(source: string) {
    const payload = this.#json.decode(source);
    if (!this.validateDefault(payload).valid) throw new Error("Invalid default rule payload.");
    return { payload, json: this.#json.encode(payload, 2048) };
  }

  validateDefault(payload: unknown) {
    return this.#default.validate(payload);
  }

  decodeDefault(condition: string, directive: string, severity: string) {
    const payload = { condition, directive, severity };
    const result = this.validateDefault(payload);
    if (!result.valid) throw new Error("Rule requires nonblank Condition, a directive body, and Severity required or recommended.");
    const json = this.#json.encode(payload, 2048);
    return { payload, json };
  }
}
