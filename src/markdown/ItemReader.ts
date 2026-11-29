import { KnowledgeFailure } from "../knowledge/KnowledgeFailure.ts";
import { CollectionReader } from "./CollectionReader.ts";
import { ItemPayload } from "./ItemPayload.ts";
import { MarkdownSource } from "./MarkdownSource.ts";
import { RuleValidator } from "../schema/RuleValidator.ts";
import { StrictJson } from "../schema/StrictJson.ts";

const name = "[a-z0-9]+(?:-[a-z0-9]+)*";
const revision = "[A-Za-z0-9_-]+";
const local = new RegExp("^"+name+"(?:@"+revision+")?$");
const qualified = new RegExp("^("+name+")#(section|context|rule)/("+name+")@("+revision+")$");
const allowed = {
  collection:["selection","contexts"], section:["contexts","rules","same text as","keep text","already held","reuse"],
  context:["rules","same text as","keep text","already held"], rule:["schema","severity","condition","already held"]
} as const;

type Item = {kind:"section"|"context"|"rule";reference:string;dependency:boolean;metadata:Record<string,string>;payload?:string;schemaJson?:string};

/** Lexical decoding only; existing revisions, authorization and relationship resolution are separate. */
export class ItemReader {
  readonly #reader = new CollectionReader();
  readonly #payload = new ItemPayload();
  readonly #markdown = new MarkdownSource();
  readonly #rules = new RuleValidator();
  readonly #json = new StrictJson();

  read(input:string,aggregate=false) {
    if (typeof input !== "string" || !input.isWellFormed() || new TextEncoder().encode(input).length > 262144) throw new Error("Markdown input limit exceeded.");
    const structure = this.#reader.read(input);
    if (!local.test(structure.collection.reference)) throw new Error("Invalid collection reference.");
    const collection = structure.collection.reference.split("@")[0]!;
    const headings = [structure.collection,...structure.items];
    const items: Item[] = [];
    const seen = new Set<string>();
    let dependency = false;
    let metadata: Record<string,string> = {};
    const problems:string[]=[];
    let omitted=false;
    for (let i=0;i<headings.length;i++) {
      const heading = headings[i]!;
      const next = headings[i+1];
      const raw = structure.source.slice(heading.end,next?.start ?? structure.source.length);
      try {
      const block = this.#block(raw, Boolean(next),heading.kind);
      if (heading.kind === "collection") {
        metadata = block.metadata;
        if (block.body) throw new Error("Collection header cannot contain a payload.");
        continue;
      }
      if (heading.kind === "dependencies") {
        if (block.body || Object.keys(block.metadata).length) throw new Error("Invalid dependencies header.");
        dependency = true;
        continue;
      }
      let reference = heading.reference;
      const full = qualified.exec(reference);
      if (dependency) {
        if (!full || full[2] !== heading.kind) throw new Error("Dependencies require qualified pinned references.");
        if ("keep text" in block.metadata) throw new Error("Dependencies cannot Keep text.");
      } else if (full) {
        if (full[1] !== collection || full[2] !== heading.kind || heading.kind === "rule") throw new Error("Invalid editable reference.");
        reference = full[3]+"@"+full[4];
      } else if (!local.test(reference)) throw new Error("Invalid item reference.");
      const itemName = dependency ? full![3] : reference.split("@")[0];
      if (heading.kind === "rule" && itemName === "none") throw new Error("Reserved rule name.");
      const key = dependency ? reference : heading.kind+"/"+itemName;
      if (seen.has(key)) throw new Error("Duplicate definition.");
      seen.add(key);
      const item: Item = {kind:heading.kind,reference,dependency,metadata:block.metadata};
      const m = item.metadata;
      for (const label of ["contexts","rules"] as const) if (label in m) {
        const refs=m[label]!.split(",").map(x=>x.trim());
        if (label==="rules" && refs.length===1 && refs[0]==="none") continue;
        if (refs.some(x=>x==="none" || (!local.test(x) && qualified.exec(x)?.[2] !== (label==="contexts"?"context":"rule"))) || new Set(refs).size!==refs.length) throw new Error("Invalid association list.");
      }
      const forms=["same text as","keep text","already held","reuse"].filter(x=>x in m);
      if (forms.length>1 || (forms.length && block.body)) throw new Error("Body forms are mutually exclusive.");
      if (forms.length) {
        const form=forms[0]!;
        if (form==="keep text" || form==="already held") {
          if (m[form]!=="true" || !reference.includes("@")) throw new Error("Body stub requires an exact revision and true.");
        } else {
          const pin=qualified.exec(m[form]!);
          if (!pin || (form==="reuse"?pin[2]!=="section":!["section","context"].includes(pin[2]!))) throw new Error("Body reference requires an exact qualified pin.");
        }
        if (form==="reuse" && ("contexts" in m || "rules" in m)) throw new Error("Reuse cannot override associations.");
        if (heading.kind==="rule" && ("severity" in m || "condition" in m)) throw new Error("Rule stub cannot carry projection metadata.");
      } else if (heading.kind==="rule") {
        this.#rule(item,block.body);
      } else {
        item.payload=this.#payload.decode(block.body);
        const limit=heading.kind==="section"?2048:4096;
        if (new TextEncoder().encode(item.payload).length>limit) throw new Error("Information payload exceeds "+limit+" bytes.");
      }
      items.push(item);
      } catch(error) {
        if(!aggregate||heading.kind==="collection"||heading.kind==="dependencies")throw error;
        if(problems.length>=16){omitted=true;continue;}
        // Only fixed, allowlisted diagnostics; schema/parser exceptions may contain input.
        const safe=new Set(["Invalid association list.","Duplicate definition.","Invalid item reference.","Invalid editable reference.","Reserved rule name.","Dependencies require qualified pinned references.","Dependencies cannot Keep text.","Body forms are mutually exclusive.","Body stub requires an exact revision and true.","Body reference requires an exact qualified pin.","Reuse cannot override associations.","Rule stub cannot carry projection metadata.","Unknown or misplaced metadata label.","Duplicate metadata label.","Empty metadata value.","Separate metadata and payload with a blank line.","Rule requires Schema.","Rule requires fenced JSON.","Invalid readable rule projection.","Information payload exceeds 2048 bytes.","Information payload exceeds 4096 bytes."]);
        const message=error instanceof Error&&safe.has(error.message)?error.message:"Invalid definition payload or rule schema. Review the writing guide.";
        problems.push("Definition "+i+" ("+heading.kind+"): "+message);
      }
    }
    if(problems.length)throw new KnowledgeFailure("VALIDATION_FAILED",problems.join("\nProblem: ")+(omitted?"\nMore errors not shown.":""));
    if ("selection" in metadata && metadata.selection!=="all") {
      const selections=metadata.selection!.split(",").map(x=>x.trim());
      if (selections.some(x=>!new RegExp("^(?:(section|context|rule)/)?"+name+"$").test(x)) || new Set(selections).size!==selections.length) throw new Error("Invalid Selection.");
    }
    if ("contexts" in metadata && metadata.contexts!.split(",").some(x=>!local.test(x.trim()) && qualified.exec(x.trim())?.[2]!=="context")) throw new Error("Invalid collection contexts.");
    return {collection:structure.collection.reference,metadata,items};
  }

  #block(raw:string, next:boolean,kind:keyof typeof allowed|"dependencies") {
    const metadata:Record<string,string> = Object.create(null);
    let rest=raw.replace(/^\r?\n/,"");
    // Strip only the structural separator at the end.
    rest=rest.replace(next?/(?:\r?\n){2}$/:/\r?\n$/,"");
    const labels:readonly string[]=kind==="dependencies"?[]:allowed[kind];
    const known=Object.values(allowed).flat() as readonly string[];
    const linePattern=/^([A-Za-z][A-Za-z \t]*)[ \t]*:[ \t]*(.*?)[ \t]*(?:\r?\n|$)/;
    if (/^\r?\n/.test(rest)) {
      const candidate=rest.replace(/^\r?\n/,"");
      const label=linePattern.exec(candidate)?.[1]?.trim().toLowerCase().replace(/[ \t]+/g," ");
      if (label && known.includes(label)) rest=candidate;
    }
    while (rest && !/^\r?\n/.test(rest)) {
      const match=linePattern.exec(rest);
      if (!match) break;
      const label=match[1]!.trim().toLowerCase().replace(/[ \t]+/g," ");
      if (!labels.includes(label)) throw new Error("Unknown or misplaced metadata label.");
      if (Object.hasOwn(metadata,label)) throw new Error("Duplicate metadata label.");
      if (!match[2]) throw new Error("Empty metadata value.");
      if (label==="condition" && match[2]!==match[2].trim()) throw new Error("Invalid Condition.");
      metadata[label]=match[2]!;
      rest=rest.slice(match[0].length);
    }
    if (rest && !/^\r?\n/.test(rest)) throw new Error("Separate metadata and payload with a blank line.");
    return {metadata,body:rest.replace(/^\r?\n/,"")};
  }

  #rule(item:Item,body:string) {
    const m=item.metadata;
    const schema=m.schema;
    if (!schema) throw new Error("Rule requires Schema.");
    const nodes=this.#markdown.parse(body).children;
    const fenced=nodes.length>0 && nodes.every(n=>n.type==="code" && n.position?.start.column===1);
    if (schema==="default-v1" && ("condition" in m || "severity" in m)) {
      if (!m.condition || !m.severity || (fenced && nodes[0]?.type==="code" && nodes[0].lang==="json")) throw new Error("Invalid readable rule projection.");
      item.payload=this.#rules.decodeDefault(m.condition,this.#payload.decode(body),m.severity).json;
      return;
    }
    if ("condition" in m || "severity" in m || !fenced) throw new Error("Rule requires fenced JSON.");
    const blocks=nodes.map(n=>{
      if(n.type!=="code") throw new Error("Invalid rule fence.");
      const raw=body.slice(n.position!.start.offset,n.position!.end.offset);
      const open=/^(`{3,}|~{3,})(pmcp-schema|json)[ \t]*\r?\n/.exec(raw);
      if(!open || !new RegExp("\\r?\\n"+open[1]![0]+"{"+open[1]!.length+",}[ \\t]*$").test(raw)) throw new Error("Close rule JSON fence.");
      return {lang:open[2],value:n.value};
    });
    if (schema==="inline" && blocks.length===2 && blocks[0]!.lang==="pmcp-schema" && blocks[1]!.lang==="json") {
      const decoded=this.#rules.decodeCustom(blocks[0]!.value,blocks[1]!.value);
      item.payload=decoded.json;item.schemaJson=decoded.schemaJson;return;
    }
    if (blocks.length!==1 || blocks[0]!.lang!=="json") throw new Error("Invalid rule JSON representation.");
    if (schema==="default-v1") item.payload=this.#rules.decodeDefaultJson(blocks[0]!.value).json;
    else {
      if (qualified.exec(schema)?.[2]!=="rule") throw new Error("Schema requires an exact rule reference.");
      const value=this.#json.decode(blocks[0]!.value);
      if (!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Rule payload must be an object.");
      item.payload=this.#json.encode(value,2048); // Validate against resolved schema before publication.
    }
  }
}
