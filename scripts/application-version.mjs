import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {pathToFileURL} from "node:url";

// One-time migration boundary: accepted CI 47364581906, version 0.1.0.
export const initialBaseline="bcaa358d4d892c2d107490e9f36a107f5fddecda";
const applicationPath=/^(src\/|guides\/|schemas\/|worker\.ts$|pmcp\.ts$|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|wrangler\.json$|spec\/.*\.json$)/;
const versionBot="chore: increment application patch version\npmcp-version-bot@users.noreply.github.com\n";
const dependencyBot="chore: commit audited pnpm lockfile\npmcp-dependency-bot@users.noreply.github.com\n";
const paths=(git,a,b)=>git("diff","--name-only","-z",a,b).split("\0").filter(Boolean);
const manifest=(git,ref)=>JSON.parse(git("show",ref+":package.json"));
export function nextPatch(version){
  const m=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if(!m)throw Error("Expected numeric application version");
  return m[1]+"."+m[2]+"."+(BigInt(m[3])+1n);
}
export function versionState(git,baseline=initialBaseline){
  // First-parent history is the direct-main release lineage.
  const commits=git("rev-list","--first-parent","--reverse",baseline+"..HEAD").trim().split("\n").filter(Boolean);
  const ancestry=git("rev-list","--first-parent","HEAD").trim().split("\n");
  if(!ancestry.includes(baseline))throw Error("Missing version baseline in main lineage");
  let anchor=baseline;
  let previous=baseline;
  let audited=false;
  let auditPending=false;
  let version=manifest(git,baseline).version;
  for(const commit of commits){
    const old=manifest(git,previous);
    const current=manifest(git,commit);
    const changed=paths(git,previous,commit);
    if(current.version!==version){
      const {version:a,...restOld}=old;
      const {version:b,...restNew}=current;
      if(auditPending||b!==nextPatch(version)||changed.length!==1||changed[0]!=="package.json"||
          !isDeepStrictEqual(restOld,restNew)||git("log","-1","--format=%s%n%ae",commit)!==versionBot)
        throw Error("Unrecognized version change requires reconciliation");
      anchor=commit;version=b;audited=false;
    }else if(git("log","-1","--format=%s%n%ae",commit)===dependencyBot&&
        changed.every(p=>p==="pnpm-lock.yaml")){
      audited=true;
      auditPending=false;
    }else if(changed.some(p=>p==="package.json"||p==="pnpm-workspace.yaml"||p==="pnpm-lock.yaml")){
      auditPending=true;
    }
    previous=commit;
  }
  const next=audited||paths(git,anchor,"HEAD").some(p=>applicationPath.test(p))?nextPatch(version):null;
  return {auditPending,next};
}
export function pendingVersion(git,baseline=initialBaseline){
  const state=versionState(git,baseline);
  if(state.auditPending)throw Error("Dedicated dependency audit pending");
  return state.next;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const git=(...args)=>execFileSync("git",args,{encoding:"utf8"});
  const next=pendingVersion(git);
  if(next!==null){
    const raw=readFileSync("package.json","utf8");
    const expected={...JSON.parse(raw),version:next};
    const updated=raw.replace(/("version"\s*:\s*")[^"]+(")/,(_,a,b)=>a+next+b);
    if(!isDeepStrictEqual(JSON.parse(updated),expected))throw Error("Unexpected manifest change");
    writeFileSync("package.json",updated);
  }
}
