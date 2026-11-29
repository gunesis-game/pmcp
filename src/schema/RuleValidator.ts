import defaultSchema from "../../schemas/default-rule-v1.schema.json" with { type: "json" };
import { SchemaValidator } from "./SchemaValidator.ts";
import { SchemaAdmission } from "./SchemaAdmission.ts";
import { StrictJson } from "./StrictJson.ts";

/** Applies the real built-in rule schema. Custom schemas must pass the conservative admission profile. */
export class RuleValidator {
  static readonly #schemaBytes=16384;
  static readonly #payloadBytes=2048;
  readonly #json = new StrictJson();
  readonly #default = new SchemaValidator(defaultSchema);

  validateCustom(schema: unknown, payload: unknown) {
    return this.#custom(schema,payload).result;
  }

  #custom(schema:unknown,payload:unknown) {
    // Public custom payloads are decoded JSON objects, not arbitrary JS values.
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Rule payload must be a JSON object.");
    const json = this.#json.encode(payload, RuleValidator.#payloadBytes);
    const schemaJson=this.#json.encode(schema,RuleValidator.#schemaBytes);
    const admitted = new SchemaAdmission().admit(this.#json.decode(schemaJson,RuleValidator.#schemaBytes));
    return {result:new SchemaValidator(admitted).validate(JSON.parse(json)),schemaJson,json};
  }

  decodeCustom(schemaSource: string, payloadSource: string) {
    const schema = this.#json.decode(schemaSource);
    const payload = this.#json.decode(payloadSource);
    const {result,schemaJson,json}=this.#custom(schema,payload);
    if (!result.valid) throw new Error("Rule payload does not satisfy its schema.");
    return {schema,payload,schemaJson,json};
  }

  decodeDefaultJson(source: string) {
    const payload = this.#json.decode(source);
    if (!this.validateDefault(payload).valid) throw new Error("Invalid default rule payload.");
    return { payload, json: this.#json.encode(payload, RuleValidator.#payloadBytes) };
  }

  validateDefault(payload: unknown) {
    return this.#default.validate(payload);
  }

  decodeDefault(condition: string, directive: string, severity: string) {
    const payload = { condition, directive, severity };
    const result = this.validateDefault(payload);
    if (!result.valid) throw new Error("Rule requires nonblank Condition, a directive body, and Severity required or recommended.");
    const json = this.#json.encode(payload, RuleValidator.#payloadBytes);
    return { payload, json };
  }
}
