// Minimal fixture for one collection with one context and one section.
// Only exact statements emitted by that scenario are accepted.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
export class PublicationFixture {
 committed={};
 begin(session){session.data=structuredClone(this.committed);}
 commit(session){if(session.role==="rw")this.committed=session.data;}
 query(session,stmt){
  const args=stmt.args.map(a=>{assert.ok(["text","integer"].includes(a.type));return a.type==="integer"?Number(a.value):a.value;});
  const data=session.data;
  const table=name=>data[name]??[];
  const select=(columns,rows)=>({columns,data:rows,affected:0});
  const match=(row,prefix)=>prefix.every((v,i)=>row[i]===v);
  const sql=stmt.sql;
  if(sql==="SELECT revision FROM collection_heads WHERE collection=?")return select(["revision"],table("collection_heads").filter(r=>match(r,args)).map(r=>[r[1]]));
  if(sql==="SELECT content FROM content WHERE id=?")return select(["content"],table("content").filter(r=>match(r,args)).map(r=>[r[1]]));
  for(const [kind,entity,id] of [["context","contexts","context_id"],["section","frames","frame_id"]]){
   if(sql==="SELECT name,revision FROM collection_"+kind+"s WHERE collection=? AND collection_revision=? ORDER BY "+(kind==="section"?"position":"name")+" LIMIT 4097")
    return select(["name","revision"],table("collection_"+kind+"s").filter(r=>match(r,args)).map(r=>r.slice(2,4)));
   if(sql==="SELECT c.content AS payload FROM "+kind+"_revisions r JOIN "+entity+" e ON e.id=r."+id+" JOIN content c ON c.id=e.content_id WHERE r.collection=? AND r.name=? AND r.revision=?"){
    const revision=table(kind+"_revisions").find(r=>match(r,args));
    if(!revision)return select(["payload"],[]);
    const item=table(entity).find(r=>r[0]===revision[3]);assert.ok(item);
    const content=table("content").find(r=>r[0]===item[1]);assert.ok(content);
    return select(["payload"],[[content[1]]]);
   }
  }
  if(sql==="SELECT name,revision FROM collection_rules WHERE collection=? AND collection_revision=? ORDER BY name LIMIT 4097")return select(["name","revision"],[]);
  for(const name of ["section_context_pins","section_rule_pins","context_rule_pins"]){
   if(sql==="SELECT target_collection,target_name,target_revision FROM "+name+" WHERE collection=? AND name=? AND revision=? ORDER BY position LIMIT 129")
    return select(["target_collection","target_name","target_revision"],table(name).filter(r=>match(r,args)).map(r=>r.slice(4)));
  }
  const inserts={"INSERT INTO collections(name) VALUES (?)":"collections","INSERT INTO content(id,content) VALUES (?,?)":"content","INSERT INTO contexts VALUES (?,?)":"contexts","INSERT INTO frames VALUES (?,?)":"frames","INSERT INTO context_revisions VALUES (?,?,?,?)":"context_revisions","INSERT INTO section_revisions VALUES (?,?,?,?)":"section_revisions","INSERT INTO section_context_pins VALUES (?,?,?,?,?,?,?)":"section_context_pins","INSERT INTO documents(id) VALUES (?)":"documents","INSERT INTO collection_revisions(collection,revision,document_id) VALUES (?,?,?)":"collection_revisions","INSERT INTO collection_sections VALUES (?,?,?,?,?)":"collection_sections","INSERT INTO collection_contexts VALUES (?,?,?,?)":"collection_contexts","INSERT INTO collection_heads(collection,revision) VALUES (?,?)":"collection_heads"};
  const name=inserts[sql];assert.ok(name,"Unexpected publication SQL: "+sql);assert.equal(session.role,"rw");
  if(name==="content")assert.equal(args[0],createHash("sha256").update(args[1],"utf8").digest("hex"));
  (data[name]??=[]).push(args);
  return {columns:[],data:[],affected:1};
 }
}
