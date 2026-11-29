import { MarkdownSource } from "./MarkdownSource.ts";
import type { CollectionStructure, StructuralHeading } from "./StructuralHeading.ts";

/** Reads PMCP structural headings, not payloads, references or stored knowledge. */
export class CollectionReader {
  readonly #markdown = new MarkdownSource();

  read(input: string): CollectionStructure {
    const source = this.#markdown.unwrap(input);
    const headings = this.#headings(source);
    const collection = headings[0];
    if (!collection || collection.kind !== "collection" || source.slice(0, collection.start).trim()) {
      throw new Error("Submit one Markdown collection beginning with # Collection:.");
    }
    if (headings.slice(1).some(item => item.kind === "collection")) {
      throw new Error("Submit only one editable collection.");
    }
    const items = headings.slice(1);
    const dependencies = items.filter(item => item.kind === "dependencies");
    if (dependencies.length > 1) throw new Error("Only one read-only dependency block is allowed.");
    const header = source.slice(collection.end, items[0]?.start ?? source.length);
    const selections = [...header.matchAll(/^Selection[ \t]*:[ \t]*([^\r\n]+)$/gim)];
    if (selections.length > 1) throw new Error("Duplicate Selection label.");
    return { source, collection, selection: selections[0]?.[1]?.trim(), items };
  }

  #headings(source: string): StructuralHeading[] {
    const result: StructuralHeading[] = [];
    for (const node of this.#markdown.parse(source).children) {
      if (node.type !== "heading" || node.position?.start.column !== 1) continue;
      const start = node.position.start.offset;
      const end = node.position.end.offset;
      if (start === undefined || end === undefined) throw new Error("Missing source offsets.");
      const raw = source.slice(start, end);
      const match = /^(#{1,2})[ \t]+(Collection|Section|Context|Rule)[ \t]*:[ \t]*(\S+)[ \t]*$/i.exec(raw);
      if (match) {
        const kind = match[2]!.toLowerCase() as StructuralHeading["kind"];
        if ((kind === "collection" ? 1 : 2) !== node.depth) continue;
        result.push({ kind, reference: match[3]!, start, end });
      } else if (node.depth === 1 && /^#[ \t]+Dependencies[ \t]+\(read-only\)[ \t]*$/i.test(raw)) {
        result.push({ kind: "dependencies", reference: "", start, end });
      }
    }
    return result;
  }
}
