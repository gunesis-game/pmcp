import { ItemReader } from "./ItemReader.ts";
import { ItemPayload } from "./ItemPayload.ts";
import { StrictJson } from "../schema/StrictJson.ts";

type Document = ReturnType<ItemReader["read"]>;
type Item = Document["items"][number];

const labels = {
  selection:"Selection", contexts:"Contexts", rules:"Rules", schema:"Schema", severity:"Severity", condition:"Condition",
  "same text as":"Same text as", "keep text":"Keep text", "already held":"Already held", reuse:"Reuse"
} as const;

/** Serialize one lexical collection; no reference resolution or revision allocation. */
export class CollectionWriter {
  readonly #reader = new ItemReader();
  readonly #payload = new ItemPayload();
  readonly #json = new StrictJson();

  write(document: Document): string {
    const blocks = [this.#header("# Collection: "+document.collection,document.metadata,["selection","contexts"])];
    let dependency = false;
    for (const item of document.items) {
      if (item.dependency && !dependency) {
        blocks.push("# Dependencies (read-only)");
        dependency = true;
      }
      if (!item.dependency && dependency) throw new Error("Editable items must precede dependencies.");
      blocks.push(this.#item(item));
    }
    const output = blocks.join("\n\n")+"\n";
    // Verify the serialized lexical values, not just the presence of headings.
    const decoded = this.#reader.read(output);
    if (this.#identity(document) !== this.#identity(decoded)) throw new Error("Collection cannot be serialized losslessly.");
    return output;
  }

  #item(item: Item): string {
    const heading = "## "+item.kind[0]!.toUpperCase()+item.kind.slice(1)+": "+item.reference;
    const metadata = {...item.metadata};
    const order = item.kind==="rule" ? ["schema","severity","condition","already held"] :
      ["contexts","rules","same text as","keep text","already held","reuse"];
    if (item.payload===undefined) return this.#header(heading,metadata,order);
    if (item.kind==="rule") {
      const payload = this.#json.decode(item.payload);
      if (metadata.schema==="default-v1") {
        const rule = payload as {condition:string;directive:string;severity:string};
        if (typeof rule.condition==="string" && rule.condition.trim()===rule.condition && rule.condition.length &&
            !/[\r\n]/.test(rule.condition) && typeof rule.directive==="string" &&
            this.#plain(heading,{schema:"default-v1",severity:rule.severity,condition:rule.condition},rule.directive,item)) {
          return this.#header(heading,{schema:"default-v1",severity:rule.severity,condition:rule.condition},order)+"\n\n"+rule.directive;
        }
        delete metadata.condition;
        delete metadata.severity;
      }
      const json = this.#json.encode(payload,2048);
      const body = (metadata.schema==="inline" ? this.#fence("pmcp-schema",item.schemaJson ?? "")+"\n\n" : "")+this.#fence("json",json);
      return this.#header(heading,metadata,order)+"\n\n"+body;
    }
    const header = this.#header(heading,metadata,order);
    return header+"\n\n"+(this.#plain(heading,metadata,item.payload,item)?item.payload:this.#payload.encode(item.payload));
  }

  #plain(heading:string,metadata:Record<string,string>,payload:string,item:Item):boolean {
    if (!payload || payload.trim()!==payload) return false;
    // Use the existing reader as the authority on ambiguity, including fences
    // and tolerated metadata. A dependency needs a valid enclosing collection.
    try {
      const prefix = "# Collection: probe\n\n"+(item.dependency?"# Dependencies (read-only)\n\n":"");
      const candidate = prefix+this.#header(heading,metadata,Object.keys(labels))+"\n\n"+payload+"\n";
      const decoded = this.#reader.read(candidate).items;
      return decoded.length===1 && decoded[0]!.payload===item.payload;
    } catch { return false; }
  }

  #header(heading:string,metadata:Record<string,string>,order:readonly string[]):string {
    if (/[\r\n]/.test(heading) || Object.keys(metadata).some(key=>!order.includes(key))) throw new Error("Invalid structural metadata.");
    const lines=[heading];
    for (const key of order) if (Object.hasOwn(metadata,key)) {
      const value=metadata[key]!;
      if (typeof value!=="string" || !value || /[\r\n]/.test(value)) throw new Error("Invalid metadata value.");
      lines.push(labels[key as keyof typeof labels]+": "+value);
    }
    return lines.join("\n");
  }

  #fence(lang:string,json:string):string {
    return "```"+lang+"\n"+json+"\n```";
  }

  #identity(document:Document):string {
    const normalize=(metadata:Record<string,string>,rule=false)=>{
      const result={...metadata};
      // Projection metadata is a rendering of the canonical default payload.
      if(rule && result.schema==="default-v1") {delete result.condition;delete result.severity;}
      return result;
    };
    return this.#json.encode({collection:document.collection,metadata:normalize(document.metadata),
      items:document.items.map(item=>({kind:item.kind,reference:item.reference,dependency:item.dependency,
        metadata:normalize(item.metadata,item.kind==="rule"),...(item.payload!==undefined?{payload:item.payload}:{}),
        ...(item.schemaJson!==undefined?{schemaJson:item.schemaJson}:{})}))});
  }
}
