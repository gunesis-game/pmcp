import { fromMarkdown } from "mdast-util-from-markdown";

/** CommonMark parsing and exact source extraction only. No PMCP domain semantics. */
export class MarkdownSource {
  parse(source: string) {
    return fromMarkdown(source);
  }

  closingFence(source:string,marker:string,indent=0):RegExpExecArray|null {
    return new RegExp("(?:\\r?\\n)"+(indent?" {0,"+indent+"}":"")+marker[0]+"{"+marker.length+",}[ \\t]*$").exec(source);
  }

  unwrap(source: string): string {
    // Only an actual leading fence can enclose the complete collection.
    // Leave ordinary Markdown to the structural reader's single AST parse.
    if (!/^\s*(?:`{3,}|~{3,})/.test(source)) return source;
    const tree = this.parse(source);
    const first = tree.children[0];
    if (!first || first.type !== "code") return source;
    const start = first.position?.start.offset;
    const end = first.position?.end.offset;
    if (start === undefined || end === undefined) throw new Error("Missing source offsets.");
    const block = source.slice(start, end);
    const opening = /^(\x60{3,}|~{3,})[ \t]*(?:markdown)?[ \t]*\r?\n/i.exec(block);
    if (!opening) return source;
    if (tree.children.length !== 1 || source.slice(0, start).trim() || source.slice(end).trim()) {
      throw new Error("Remove the surrounding code fence or submit one complete fenced collection.");
    }
    const marker = opening[1]!;
    const closing = this.closingFence(block,marker);
    if (!closing) throw new Error("Close or remove the surrounding code fence.");
    return block.slice(opening[0].length, closing.index);
  }
}
