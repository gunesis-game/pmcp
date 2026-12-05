import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {pendingVersion} from "./application-version.mjs";

const repository="gunesis-game/pmcp";
const api="https://api.github.com/repos/"+repository;
// The CI workflow is identified by its file; its numeric id is read from GitHub.
const workflowFile="ci.yml";
const shaPattern=/^[0-9a-f]{40}$/;
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",timeout:30000});
async function publicGet(path){
  const response=await fetch(api+path,{redirect:"error",signal:AbortSignal.timeout(10000),
    headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"pmcp-worker-upload-guard"}});
  if(!response.ok)throw Error("GitHub evidence unavailable: HTTP "+response.status);
  return response.json();
}
export async function qualifyUpload({sha,git,request,wait=sleep,attempts=20}){
  if(!shaPattern.test(sha??"")||git("rev-parse","HEAD").trim()!==sha)
    throw Error("Build commit mismatch");
  if(git("status","--porcelain","--untracked-files=normal").trim())
    throw Error("Build checkout is not clean");
  if(pendingVersion(git)!==null)throw Error("Application version increment pending");
  async function requireCurrent(){
    const ref=await request("/git/ref/heads/main");
    if(ref?.ref!=="refs/heads/main"||ref.object?.type!=="commit"||ref.object.sha!==sha)
      throw Error("Build is not current main");
  }
  const workflow=await request("/actions/workflows/"+workflowFile);
  if(workflow?.path!==".github/workflows/"+workflowFile||workflow.state!=="active"||!Number.isSafeInteger(workflow.id))
    throw Error("CI workflow unavailable");
  const workflowId=workflow.id;
  for(let i=0;i<attempts;i++){
    await requireCurrent();
    const result=await request("/actions/workflows/"+workflowId+"/runs?branch=main&head_sha="+sha+"&per_page=100");
    if(!Array.isArray(result?.workflow_runs)||!Number.isInteger(result.total_count)||result.total_count!==result.workflow_runs.length)
      throw Error("Incomplete CI evidence");
    const runs=result.workflow_runs;
    // Pushes and main dispatches (the lockfile workflow starts CI for an empty
    // audited commit) are authoritative; any other event is unexpected.
    if(runs.some(run=>run.head_sha!==sha||run.head_branch!=="main"||!["push","workflow_dispatch"].includes(run.event)||
        run.workflow_id!==workflowId||run.head_repository?.full_name!==repository||!Number.isSafeInteger(run.id)))
      throw Error("Unexpected CI evidence");
    const latest=[...runs].sort((a,b)=>b.id-a.id)[0];
    if(latest?.status==="completed"){
      if(latest.conclusion!=="success")throw Error("Authoritative CI did not succeed");
      await requireCurrent();
      if(git("rev-parse","HEAD").trim()!==sha||git("status","--porcelain","--untracked-files=normal").trim())
        throw Error("Build checkout changed");
      return latest.id;
    }
    if(i+1<attempts)await wait(15000);
  }
  throw Error("Authoritative CI evidence deadline exceeded");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // No GitHub token or provider credential is used to obtain public evidence.
  const sha=process.env.WORKERS_CI_COMMIT_SHA;
  if(!shaPattern.test(sha??"")||git("rev-parse","HEAD").trim()!==sha)
    throw Error("Build commit mismatch");
  if(git("rev-parse","--is-shallow-repository").trim()==="true"){
    git("fetch","--unshallow","--no-tags","https://github.com/"+repository+".git","main");
  }
  const run=await qualifyUpload({sha,git,request:publicGet});
  console.log("Upload eligible: exact commit "+sha+", successful CI run "+run);
}
