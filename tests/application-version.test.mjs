import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pendingVersion,nextPatch} from "../scripts/application-version.mjs";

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
  return {git,put,commit,version,pending:()=>pendingVersion(git,baseline)};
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
