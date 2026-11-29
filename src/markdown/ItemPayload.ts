import { MarkdownSource } from "./MarkdownSource.ts";

/** Exact payload extraction and literal wrapper serialization. */
export class ItemPayload {
  readonly #markdown = new MarkdownSource();

  decode(body: string): string {
    const opening = /^(~{3,})pmcp-payload\r?\n/.exec(body);
    if (opening) {
      const marker = opening[1]!;
      const closing = new RegExp("\\n" + marker + "$");
      const match = closing.exec(body);
      if (!match || match.index < opening[0].length - 1) throw new Error("Close the exact pmcp-payload fence.");
      const payload = body.slice(opening[0].length, match.index);
      for (const line of payload.split(/\r\n|\r|\n/)) {
        if (new RegExp("^ {0,3}"+marker).test(line)) throw new Error("Literal payload fence must exceed every leading tilde run.");
      }
      return payload;
    }
    if (/^~{3,}pmcp-payload(?:\s|$)/.test(body)) throw new Error("Invalid literal payload wrapper.");
    // CommonMark determines which fenced blocks are code, not a line-based parser.
    for (const node of this.#markdown.parse(body).children) {
      if (node.type !== "code" || node.position?.start.offset === undefined || node.position.end.offset === undefined) continue;
      const raw = body.slice(node.position.start.offset,node.position.end.offset);
      const fence = /^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)/.exec(raw);
      if (!fence) continue;
      const marker = fence[1]!;
      if (!new RegExp("\\n {0,3}" + marker[0] + "{" + marker.length + ",}[ \\t]*$").test(raw)) {
        throw new Error("Close ordinary Markdown code fences.");
      }
    }
    return body;
  }

  encode(payload: string): string {
    // Always using the explicit literal representation is legal and lossless.
    let length = 3;
    for (const line of payload.split(/\r\n|\r|\n/)) {
      const run = /^ {0,3}(~+)/.exec(line)?.[1]?.length ?? 0;
      length = Math.max(length,run+1);
    }
    const marker = "~".repeat(length);
    return marker + "pmcp-payload\n" + payload + "\n" + marker;
  }
}
