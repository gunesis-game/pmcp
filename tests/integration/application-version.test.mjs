import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pendingVersion,nextPatch,versionState} from "../../scripts/application-version.mjs";

function fixture(t){
  const cwd=mkdtempSync(join(tmpdir(),"pmcp-version-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"});
  git("init","-q");git("config","user.name","test");git("config","user.email","test@example.invalid");
  const put=(p,s)=>{mkdirSync(join(cwd,p,".."),{recursive:true});writeFileSync(join(cwd,p),s);};
  const commit=(message="change",email="test@example.invalid")=>{
    git("add",".");git("-c","user.email="+email,"commit","-q","--allow-empty","-m",message);
    return git("rev-parse","HEAD").trim();
  };
  const version=v=>put("package.json",JSON.stringify({name:"pmcp",version:v}));
  version("0.1.0");const baseline=commit("baseline");
  return {git,put,commit,version,pending:()=>pendingVersion(git,baseline),state:()=>versionState(git,baseline)};
}
test("test and documentation pushes do not create increments",t=>{
  const f=fixture(t);f.put("tests/test.mjs","test");f.commit();f.put("README.md","docs");f.commit();
  assert.equal(f.pending(),null);
});
test("concurrent test push inherits outstanding application change; version commit clears it",t=>{
  const f=fixture(t);f.put("worker.ts","app");f.commit();f.put("tests/test.mjs","test");f.commit();
  assert.equal(f.pending(),"0.1.1");assert.equal(f.pending(),"0.1.1");
  f.version("0.1.1");f.commit("chore: increment application patch version","pmcp-version-bot@users.noreply.github.com");
  assert.equal(f.pending(),null);f.put("schemas/tool.json","{}");f.commit();assert.equal(f.pending(),"0.1.2");
});
test("reject mixed or unauthorized version changes",t=>{
  const f=fixture(t);f.version("0.1.1");f.put("worker.ts","app");
  f.commit("chore: increment application patch version","pmcp-version-bot@users.noreply.github.com");
  assert.throws(f.pending,/Unrecognized version change/);
});
test("audited empty lockfile commit qualifies once",t=>{
  const f=fixture(t);f.commit("chore: commit audited pnpm lockfile","pmcp-dependency-bot@users.noreply.github.com");
  assert.equal(f.pending(),"0.1.1");f.version("0.1.1");f.commit("chore: increment application patch version","pmcp-version-bot@users.noreply.github.com");assert.equal(f.pending(),null);
});
test("patch arithmetic is exact",()=>assert.equal(nextPatch("0.1.999999999999999999"),"0.1.1000000000000000000"));

test("manifest and workspace changes wait for dedicated audit before one increment",t=>{
  const f=fixture(t);
  f.put("package.json",JSON.stringify({name:"pmcp",version:"0.1.0",description:"metadata"}));f.commit();
  f.put("tests/test.mjs","test");f.commit();
  assert.equal(f.state().auditPending,true);assert.throws(f.pending,/Dedicated dependency audit pending/);
  f.commit("chore: commit audited pnpm lockfile","pmcp-dependency-bot@users.noreply.github.com");
  assert.equal(f.state().auditPending,false);assert.equal(f.pending(),"0.1.1");
  f.put("package.json",JSON.stringify({name:"pmcp",version:"0.1.1",description:"metadata"}));
  f.commit("chore: increment application patch version","pmcp-version-bot@users.noreply.github.com");
  assert.deepEqual(f.state(),{auditPending:false,next:null});
  f.put("pnpm-workspace.yaml","packages: []");f.commit();
  assert.throws(f.pending,/Dedicated dependency audit pending/);
});
test("direct lockfile changes and later dependency drift require another audit",t=>{
  const f=fixture(t);f.put("pnpm-lock.yaml","lock");f.commit();
  assert.throws(f.pending,/Dedicated dependency audit pending/);
  f.put("pnpm-lock.yaml","audited lock");f.commit("chore: commit audited pnpm lockfile","pmcp-dependency-bot@users.noreply.github.com");
  assert.equal(f.pending(),"0.1.1");
  f.put("pnpm-workspace.yaml","packages: []");f.commit();
  assert.equal(f.state().auditPending,true);
  f.commit("chore: commit audited pnpm lockfile","pmcp-dependency-bot@users.noreply.github.com");
  assert.equal(f.pending(),"0.1.1");
});
test("premature version commit cannot bypass outstanding dedicated audit",t=>{
  const f=fixture(t);f.put("pnpm-workspace.yaml","packages: []");f.commit();
  f.version("0.1.1");f.commit("chore: increment application patch version","pmcp-version-bot@users.noreply.github.com");
  assert.throws(f.pending,/Unrecognized version change/);
});

test("independent version writers cannot both advance the same main head",t=>{
  const root=mkdtempSync(join(tmpdir(),"pmcp-version-race-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const remote=join(root,"remote.git"),seed=join(root,"seed");
  const run=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  run(root,"init","--bare","--initial-branch=main",remote);
  run(root,"clone",remote,seed);
  const setup=cwd=>{run(cwd,"config","user.name","pmcp-version-bot");run(cwd,"config","user.email","pmcp-version-bot@users.noreply.github.com");};
  setup(seed);
  writeFileSync(join(seed,"package.json"),JSON.stringify({name:"pmcp",version:"0.1.0"}));
  run(seed,"add",".");run(seed,"commit","-m","baseline");
  const baseline=run(seed,"rev-parse","HEAD").trim();
  writeFileSync(join(seed,"worker.ts"),"application change");
  run(seed,"add",".");run(seed,"commit","-m","application");run(seed,"push","origin","HEAD:refs/heads/main");
  const workers=["first","second"].map(name=>{
    const cwd=join(root,name);
    run(root,"clone",remote,cwd);setup(cwd);
    const git=(...args)=>run(cwd,...args);
    assert.equal(pendingVersion(git,baseline),"0.1.1");
    // Distinct commit messages are not permitted; distinct committer dates
    // produce competing commits with the same authorized version-only tree.
    writeFileSync(join(cwd,"package.json"),JSON.stringify({name:"pmcp",version:"0.1.1"}));
    git("add","package.json");
    execFileSync("git",["commit","-m","chore: increment application patch version"],{cwd,env:{...process.env,GIT_AUTHOR_DATE:name==="first"?"2026-01-01T00:00:00Z":"2026-01-01T00:00:01Z",GIT_COMMITTER_DATE:name==="first"?"2026-01-01T00:00:00Z":"2026-01-01T00:00:01Z"},stdio:"pipe"});
    return git;
  });
  const [first,second]=workers;
  assert.notEqual(first("rev-parse","HEAD"),second("rev-parse","HEAD"));
  first("push","origin","HEAD:refs/heads/main");
  assert.throws(()=>second("push","origin","HEAD:refs/heads/main"));
  second("fetch","origin","main");
  second("switch","--detach","FETCH_HEAD");
  assert.equal(pendingVersion(second,baseline),null);
  assert.equal(second("rev-parse","HEAD"),first("rev-parse","HEAD"));
  assert.equal(JSON.parse(second("show","HEAD:package.json")).version,"0.1.1");
});
