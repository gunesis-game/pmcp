import { randomUUID } from "node:crypto";
import { ContentAddress } from "../knowledge/ContentAddress.ts";
import type { Pin, ResolvedItem } from "../knowledge/Reference.ts";
import type { MutationPlan } from "../write/MutationPlan.ts";
import type { KnowledgeTransaction, SqlValue } from "./KnowledgeTransaction.ts";

/** Insert an internally generated plan in its original transaction. No public plan input. */
export class KnowledgePublisher {
  readonly #tx:KnowledgeTransaction;
  readonly #hash=new ContentAddress();
  readonly #verified=new Map<string,string>();
  constructor(tx:KnowledgeTransaction){this.#tx=tx;}

  async publish(plan:MutationPlan):Promise<void>{
    if(plan.unchanged)return;
    this.#verified.clear();
    const snapshot=plan.snapshot;
    if(plan.previousRevision===undefined)await this.#tx.execute("INSERT INTO collections(name) VALUES (?)",[snapshot.name],1);
    for(const item of plan.additions)await this.#insert(item);
    const documentId=randomUUID();
    await this.#tx.execute("INSERT INTO documents(id) VALUES (?)",[documentId],1);
    await this.#tx.execute("INSERT INTO collection_revisions(collection,revision,document_id) VALUES (?,?,?)",[snapshot.name,snapshot.revision,documentId],1);
    await this.#insertRows("collection_sections",5,snapshot.sections.map((pin,position)=>[snapshot.name,snapshot.revision,pin.name,pin.revision,position]));
    for(const [table,pins] of [["collection_contexts",snapshot.contexts],["collection_rules",snapshot.rules]] as const){
      await this.#insertRows(table,4,pins.map(pin=>[snapshot.name,snapshot.revision,pin.name,pin.revision]));
    }
    const changes=plan.previousRevision===undefined?
      await this.#tx.execute("INSERT INTO collection_heads(collection,revision) VALUES (?,?)",[snapshot.name,snapshot.revision],1):
      await this.#tx.execute("UPDATE collection_heads SET revision=? WHERE collection=? AND revision=?",[snapshot.revision,snapshot.name,plan.previousRevision],1);
    if(changes!==1)throw new Error("CONFLICT: Collection publication changed.");
  }

  async #content(text:string):Promise<string>{
    const value=this.#hash.create(text);
    const verified=this.#verified.get(value.Id);
    if(verified!==undefined){
      if(verified!==text)throw new Error("Content identity mismatch.");
      return value.Id;
    }
    const existing=(await this.#tx.query("SELECT content FROM content WHERE id=?",[value.Id]))[0];
    if(existing){
      if(existing.content!==text)throw new Error("Content identity mismatch.");
    }else await this.#tx.execute("INSERT INTO content(id,content) VALUES (?,?)",[value.Id,text],1);
    this.#verified.set(value.Id,text);
    return value.Id;
  }

  async #insert(item:ResolvedItem){
    const pin=item.reference;
    const id=randomUUID(),content=await this.#content(item.payload);
    const args=[pin.collection,pin.name,pin.revision,id];
    if(pin.kind==="rule"){
      if(item.schemaJson===undefined)throw new Error("Missing rule schema.");
      const schema=await this.#content(item.schemaJson);
      await this.#tx.execute("INSERT INTO rules VALUES (?,?,?)",[id,content,schema],1);
      await this.#tx.execute("INSERT INTO rule_revisions VALUES (?,?,?,?)",args,1);
    }else if(pin.kind==="context"){
      await this.#tx.execute("INSERT INTO contexts VALUES (?,?)",[id,content],1);
      await this.#tx.execute("INSERT INTO context_revisions VALUES (?,?,?,?)",args,1);
      await this.#associate(pin,item.rules,"context_rule_pins");
    }else{
      if(!item.contexts.length)throw new Error("Section requires at least one context.");
      await this.#tx.execute("INSERT INTO frames VALUES (?,?)",[id,content],1);
      await this.#tx.execute("INSERT INTO section_revisions VALUES (?,?,?,?)",args,1);
      await this.#associate(pin,item.contexts,"section_context_pins");
      await this.#associate(pin,item.rules,"section_rule_pins");
    }
  }

  async #associate(owner:Pin,pins:readonly Pin[],references:string){
    await this.#insertRows(references,7,pins.map((pin,position)=>
      [owner.collection,owner.name,owner.revision,position,pin.collection,pin.name,pin.revision]));
  }

  // Bound parameters and statement size; keep all batches in the original
  // transaction and charge actual affected rows through the database adapter.
  async #insertRows(table:string,width:number,rows:readonly (readonly SqlValue[])[]){
    for(let offset=0;offset<rows.length;offset+=64){
      const batch=rows.slice(offset,offset+64);
      const tuple="("+Array.from({length:width},()=>"?").join(",")+")";
      const changes=await this.#tx.execute("INSERT INTO "+table+" VALUES "+batch.map(()=>tuple).join(","),batch.flat(),batch.length);
      if(changes!==batch.length)throw new Error("Incomplete publication batch.");
    }
  }
}
