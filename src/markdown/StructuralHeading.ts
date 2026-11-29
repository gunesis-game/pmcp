export interface StructuralHeading {
  readonly kind: "collection" | "section" | "context" | "rule" | "dependencies";
  readonly reference: string;
  readonly start: number;
  readonly end: number;
}

export interface CollectionStructure {
  readonly source: string;
  readonly collection: StructuralHeading;
  readonly selection: string | undefined;
  readonly items: readonly StructuralHeading[];
}
