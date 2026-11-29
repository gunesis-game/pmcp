import type { CollectionStructure } from "../markdown/StructuralHeading.ts";

interface ExistingSection {
  readonly name: string;
  readonly revision: string;
}

interface ExistingCollection {
  readonly name: string;
  readonly revision: string;
  readonly sections: readonly ExistingSection[];
}

/** Pure replacement composition check. Must run inside the eventual atomic write transaction. */
export class ReplacementGuard {
  validate(document: CollectionStructure, current: ExistingCollection, remove: readonly string[] = []): void {
    if (document.selection !== "all") throw new Error("Replacement requires Selection: all.");
    if (document.collection.reference !== `${current.name}@${current.revision}`) {
      throw new Error("Replacement requires the current collection revision.");
    }

    const retained = this.#retainedNames(document, current.name);
    const expected = new Set(current.sections
      .filter(section => !retained.has(section.name))
      .map(section => `${current.name}#section/${section.name}@${section.revision}`));
    const actual = new Set(remove);
    if (actual.size !== remove.length || actual.size !== expected.size ||
        [...expected].some(reference => !actual.has(reference))) {
      throw new Error("Explicit removal pins must exactly match omitted existing sections.");
    }
  }

  #retainedNames(document: CollectionStructure, collection: string): Set<string> {
    const names = new Set<string>();
    for (const item of document.items) {
      if (item.kind === "dependencies") break;
      if (item.kind !== "section") continue;
      const local = item.reference.startsWith(collection + "#section/")
        ? item.reference.slice(collection.length + "#section/".length)
        : item.reference;
      const match = /^([a-z0-9]+(?:-[a-z0-9]+)*)(?:@[A-Za-z0-9_-]+)?$/.exec(local);
      if (!match) throw new Error("Invalid editable section reference.");
      const name = match[1]!;
      if (names.has(name)) throw new Error("Duplicate editable section.");
      names.add(name);
    }
    return names;
  }
}
