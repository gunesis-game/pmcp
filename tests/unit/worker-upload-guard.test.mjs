import {test} from "node:test";
import assert from "node:assert/strict";
import {qualifyUpload} from "../../scripts/worker-upload-guard.mjs";
import {initialBaseline} from "../../scripts/application-version.mjs";
const sha="a".repeat(40);
const ci={id:434666334,path:".github/workflows/ci.yml",state:"active"};
const run={id:1,head_sha:sha,head_branch:"main",event:"push",workflow_id:ci.id,
  head_repository:{full_name:"gunesis-game/pmcp"},status:"completed",conclusion:"success"};
function fixture({pending=false,dirty=false,head=sha,main=sha,runs=[run],workflow=ci}={}){
  const git=(...args)=>{
    switch(args[0]){
      case "rev-parse":return head+"\n";
      case "status":return dirty?" M worker.ts\n":"";
      case "rev-list":return args.includes("--reverse")?sha+"\n":sha+"\n"+initialBaseline+"\n";
      case "show":return '{"name":"pmcp","version":"0.1.0"}';
      case "diff":return pending?"worker.ts\0":"";
      case "log":return "test change\n";
      default:throw Error("Unexpected git command");
    }
  };
  const request=async path=>path.startsWith("/git/ref")?{ref:"refs/heads/main",object:{type:"commit",sha:main}}:
    path==="/actions/workflows/ci.yml"?workflow:{total_count:runs.length,workflow_runs:runs};
  return {sha,git,request,attempts:2,wait:async()=>{}};
}
test("upload guard admits exact current clean versioned commit with successful push CI",async()=>{
  assert.equal(await qualifyUpload(fixture()),1);
  assert.equal(await qualifyUpload(fixture({runs:[{...run,event:"workflow_dispatch"}]})),1);
});
test("upload guard rejects pending increment, dirty checkout and mismatched commit",async()=>{
  for(const [opts,match] of [[{pending:true},/increment pending/],[{dirty:true},/not clean/],[{head:"b".repeat(40)},/commit mismatch/]]){
    await assert.rejects(qualifyUpload(fixture(opts)),match);
  }
});
test("upload guard rejects stale main and non-successful authoritative CI",async()=>{
  await assert.rejects(qualifyUpload(fixture({main:"b".repeat(40)})),/not current main/);
  await assert.rejects(qualifyUpload(fixture({runs:[run,{...run,id:2,conclusion:"failure"}]})),/did not succeed/);
});
test("upload guard waits boundedly for pending CI; rejects missing or mismatched evidence",async()=>{
  await assert.rejects(qualifyUpload(fixture({runs:[]})),/deadline exceeded/);
  await assert.rejects(qualifyUpload(fixture({runs:[{...run,event:"pull_request"}]})),/Unexpected CI evidence/);
  const f=fixture();let n=0;const original=f.request;
  f.request=async path=>path.includes("/runs")&&++n===1?{total_count:1,workflow_runs:[{...run,status:"in_progress",conclusion:null}]}:original(path);
  assert.equal(await qualifyUpload(f),1);
});
test("upload guard fails closed on incomplete API evidence, unavailable API and late main drift",async()=>{
  const f=fixture();const original=f.request;
  await assert.rejects(qualifyUpload({...f,request:async p=>p.includes("/runs")?{total_count:2,workflow_runs:[run]}:original(p)}),/Incomplete/);
  await assert.rejects(qualifyUpload({...f,request:async()=>{throw Error("HTTP 429");}}),/429/);
  for(const workflow of [null,{...ci,path:".github/workflows/other.yml"},{...ci,state:"disabled_manually"},{...ci,id:"1"}])
    await assert.rejects(qualifyUpload(fixture({workflow})),/CI workflow unavailable/);
  let n=0;
  await assert.rejects(qualifyUpload({...f,request:async p=>p.startsWith("/git/ref")&&++n===2?{ref:"refs/heads/main",object:{type:"commit",sha:"b".repeat(40)}}:original(p)}),/not current main/);
});
