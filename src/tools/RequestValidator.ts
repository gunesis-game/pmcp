import strictSchemas from "../../spec/request-validation.schema.json" with { type: "json" };
import { SchemaValidator } from "../schema/SchemaValidator.ts";
import { ToolCatalog } from "./ToolCatalog.ts";

/** Validates exactly the public registration schema, then the corresponding strict schema. */
export class RequestValidator {
  readonly #validators = new Map<string, readonly SchemaValidator[]>();

  constructor(catalog = new ToolCatalog()) {
    for (const tool of catalog.list()) {
      const strict = strictSchemas.$defs[tool.name.replaceAll("_", "-")];
      if (!strict) throw new Error("Missing strict request schema.");
      this.#validators.set(tool.name, [new SchemaValidator(tool.inputSchema), new SchemaValidator(strict)]);
    }
  }

  validate(name: string, payload: unknown) {
    const validators = this.#validators.get(name);
    if (!validators) return { valid: false, errors: [], unknownTool: true };
    if (payload === undefined) return { valid: false, errors: [], unknownTool: false };
    for (const validator of validators) {
      const result = validator.validate(payload);
      if (!result.valid) return { ...result, unknownTool: false };
    }
    return { valid: true, errors: [], unknownTool: false };
  }
}
