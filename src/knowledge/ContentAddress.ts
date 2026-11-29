import { createHash } from "node:crypto";
import type { Content } from "./Entities.ts";

/** Exact UTF-8 information identity, independent of roles and storage. */
export class ContentAddress {
  create(content: string): Content {
    if (typeof content !== "string" || !content.isWellFormed()) throw new Error("Content requires valid Unicode text.");
    return Object.freeze({ Id: createHash("sha256").update(content,"utf8").digest("hex"), content });
  }

  verify(value: Content): boolean {
    return typeof value?.Id === "string" && typeof value.content === "string" &&
      value.content.isWellFormed() && this.create(value.content).Id === value.Id;
  }
}
