import searchGuide from "../../schemas/search-guide.schema.json" with { type: "json" };
import searchKnowledge from "../../schemas/search-knowledge.schema.json" with { type: "json" };
import getKnowledge from "../../schemas/get-knowledge.schema.json" with { type: "json" };
import writeGuide from "../../schemas/write-guide.schema.json" with { type: "json" };
import writeKnowledge from "../../schemas/write-knowledge.schema.json" with { type: "json" };

/** The five JSON files are the sole registered name, description and argument sources. */
export class ToolCatalog {
  readonly #tools = new Map([searchGuide, searchKnowledge, getKnowledge, writeGuide, writeKnowledge].map(schema => {
    const { title: name, description, $schema, ...inputSchema } = schema;
    return [name, { name, description, inputSchema }] as const;
  }));

  list() {
    return structuredClone([...this.#tools.values()]);
  }

  get(name: string) {
    const tool = this.#tools.get(name);
    return tool === undefined ? undefined : structuredClone(tool);
  }
}
