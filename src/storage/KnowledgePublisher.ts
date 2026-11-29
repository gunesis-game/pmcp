import { randomUUID } from "node:crypto";
import { ContentAddress } from "../knowledge/ContentAddress.ts";
import type { Pin, ResolvedItem } from "../knowledge/Reference.ts";
import type { MutationPlan } from "../write/MutationPlan.ts";
import type { KnowledgeTransaction } from "./KnowledgeTransaction.ts";
import { KnowledgeRows } from "./KnowledgeRows.ts";

/** Insert an internally generated plan in its original transaction. No public plan input. */
export class KnowledgePublisher {
  readonly #tx:KnowledgeTransaction;
  readonly #rows:KnowledgeRows;
  readonly #hash=new ContentAddress();
  constructor(tx:KnowledgeTransaction){this.#tx=tx;this.#rows=new KnowledgeRows(tx);}

  async publish(plan:MutationPlan):Promise<void>{
    if(plan.unchanged)return;
    const snapshot=plan.snapshot;
    if(plan.previousRevision===undefined)await this.#tx.execute("INSERT INTO collections(name) VALUES (?)",[snapshot.name]);
    for(const item of plan.additions)await this.#insert(item);
    const documentId=randomUUID();
    await this.#tx.execute("INSERT INTO documents(id) VALUES (?)",[documentId]);
    await this.#tx.execute("INSERT INTO collection_revisions(collection,revision,document_id) VALUES (?,?,?)",[snapshot.name,snapshot.revision,documentId]);
    for(const [position,pin] of snapshot.sections.entries()){
      await this.#tx.execute("INSERT INTO document_frames VALUES (?,?,?)",[documentId,await this.#rows.entityId(pin),position]);
      await this.#tx.execute("INSERT INTO collection_sections VALUES (?,?,?,?,?)",[snapshot.name,snapshot.revision,pin.name,pin.revision,position]);
    }
    for(const [table,pins] of [["collection_contexts",snapshot.contexts],["collection_rules",snapshot.rules]] as const){
      for(const pin of pins)await this.#tx.execute("INSERT INTO "+table+" VALUES (?,?,?,?)",[snapshot.name,snapshot.revision,pin.name,pin.revision]);
    }
    const changes=plan.previousRevision===undefined?
      await this.#tx.execute("INSERT INTO collection_heads(collection,revision) VALUES (?,?)",[snapshot.name,snapshot.revision]):
      await this.#tx.execute("UPDATE collection_heads SET revision=? WHERE collection=? AND revision=?",[snapshot.revision,snapshot.name,plan.previousRevision]);
    if(changes!==1)throw new Error("CONFLICT: Collection publication changed.");
  }

  async #content(text:string):Promise<string>{
    const value=this.#hash.create(text);
    const existing=(await this.#tx.query("SELECT content FROM content WHERE id=?",[value.Id]))[0];
    if(existing){
      if(existing.content!==text)throw new Error("Content identity mismatch.");
    }else await this.#tx.execute("INSERT INTO content(id,content) VALUES (?,?)",[value.Id,text]);
    return value.Id;
  }

  async #insert(item:ResolvedItem){
    const pin=item.reference;
    const id=randomUUID(),content=await this.#content(item.payload);
    const args=[pin.collection,pin.name,pin.revision,id];
    if(pin.kind==="rule"){
      if(item.schemaJson===undefined)throw new Error("Missing rule schema.");
      const schema=await this.#content(item.schemaJson);
      await this.#tx.execute("INSERT INTO rules VALUES (?,?,?)",[id,content,schema]);
      await this.#tx.execute("INSERT INTO rule_revisions VALUES (?,?,?,?)",args);
    }else if(pin.kind==="context"){
      await this.#tx.execute("INSERT INTO contexts VALUES (?,?)",[id,content]);
      await this.#tx.execute("INSERT INTO context_revisions VALUES (?,?,?,?)",args);
      await this.#associate(pin,id,item.rules,"context_rules","context_rule_pins");
    }else{
      if(!item.contexts.length)throw new Error("Section requires at least one context.");
      await this.#tx.execute("INSERT INTO frames VALUES (?,?)",[id,content]);
      await this.#tx.execute("INSERT INTO section_revisions VALUES (?,?,?,?)",args);
      await this.#associate(pin,id,item.contexts,"frame_contexts","section_context_pins");
      await this.#associate(pin,id,item.rules,"frame_rules","section_rule_pins");
    }
  }

  async #associate(owner:Pin,id:string,pins:readonly Pin[],entities:string,references:string){
    for(const [position,pin] of pins.entries()){
      await this.#tx.execute("INSERT INTO "+entities+" VALUES (?,?,?)",[id,await this.#rows.entityId(pin),position]);
      await this.#tx.execute("INSERT INTO "+references+" VALUES (?,?,?,?,?,?,?)",
        [owner.collection,owner.name,owner.revision,position,pin.collection,pin.name,pin.revision]);
    }
  }
}
