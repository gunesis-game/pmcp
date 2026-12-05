import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../../",import.meta.url));
const files=["tests/unit/knowledge-tools.test.mjs","tests/unit/public-contract.test.mjs","tests/unit/knowledge-store.test.mjs"];
// Isolated child loader replaces one exact source fragment in memory. No
// repository file, dependency, database or production service is modified.
const mutants=[
 ["missing changed references","src/tools/WriteAcknowledgement.ts","if(written.changed.length)","if(false)","public receipt matches committed collection"],
 ["incorrect collection revision","src/tools/WriteAcknowledgement.ts",'const blocks=["# Written: "+written.collection+"@"+written.revision];','const blocks=["# Written: "+written.collection+"@incorrect"];',"public receipt matches committed collection"],
 ["missing removed references","src/tools/WriteAcknowledgement.ts","if(written.removed.length)","if(false)","public receipt matches committed collection"],
 ["missing fork details","src/tools/WriteAcknowledgement.ts","if(written.forks.length)","if(false)","fork acknowledgements expose usage"],
 ["missing suggested rebinds","src/tools/WriteAcknowledgement.ts","if(suggestions.length)","if(false)","fork suggestion can be submitted"],
 ["unauthorized fork disclosure","src/storage/KnowledgeStore.ts",'planner.plan(request,identity.scopes.includes("pmcp:read"))','planner.plan(request,true)',"fork acknowledgements expose usage"],
 ["oversize acknowledgement admitted","src/tools/WriteAcknowledgement.ts","if(new TextEncoder().encode(markdown).length>65536)","if(false)","public oversized acknowledgement rejection"],
 ["acknowledgement prepared after publication","src/storage/KnowledgeStore.ts","const response=prepare?prepare(receipt):receipt;","let response;","acknowledgement admission rejects a mutation"],
];
function run(loader){
 const args=[...(loader?["--import",loader]:[]),"--test","--test-isolation=none","--test-reporter=spec",...files];
 // Do not inherit the parent test runner IPC reporting context.
 const env={...process.env};
 delete env.NODE_TEST_CONTEXT;
 const result=spawnSync(process.execPath,args,{cwd:root,env,encoding:"utf8",timeout:30000,maxBuffer:4194304});
 assert.ifError(result.error);
 assert.equal(result.signal,null);
 return {status:result.status,output:result.stdout+"\n"+result.stderr};
}
test("acknowledgement behavioral tests detect isolated implementation mutations",()=>{
 const baseline=run();
 assert.equal(baseline.status,0,baseline.output);
 for(const [name,path,from,to,expected] of mutants){
  let source=readFileSync(new URL("../../"+path,import.meta.url),"utf8");
  assert.equal(source.split(from).length,2,"Mutation target must be unique: "+name);
  source=source.replace(from,to);
  if(name==="acknowledgement prepared after publication"){
   const anchor="await new KnowledgePublisher(tx).publish(plan);";
   assert.equal(source.split(anchor).length,2);
   source=source.replace(anchor,anchor+"\n      response=prepare?prepare(receipt):receipt;");
  }
  const url=new URL("../../"+path,import.meta.url).href;
  const loader="import {registerHooks,stripTypeScriptTypes} from 'node:module';registerHooks({load(url,context,nextLoad){if(url!=="+JSON.stringify(url)+")return nextLoad(url,context);return {format:'module',source:stripTypeScriptTypes("+JSON.stringify(source)+"),shortCircuit:true};}});";
  const result=run("data:text/javascript;base64,"+Buffer.from(loader).toString("base64"));
  assert.equal(result.status,1,name+" survived or child process failed unexpectedly:\n"+result.output);
  assert.ok(result.output.split("\n").some(line=>line.includes("✖")&&line.includes(expected))&&result.output.includes("AssertionError"),name+" did not produce expected assertion failure:\n"+result.output);
 }
});
