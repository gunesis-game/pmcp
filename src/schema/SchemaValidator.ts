import { Validator } from "@cfworker/json-schema";

/** Draft 2020-12 validation for trusted, admitted schemas. Never compiles executable code. */
export class SchemaValidator {
  readonly #validator: Validator;

  constructor(schema: Record<string, unknown>) {
    this.#validator = new Validator(structuredClone(schema), "2020-12", false);
  }

  validate(payload: unknown) {
    return this.#validator.validate(payload);
  }
}
