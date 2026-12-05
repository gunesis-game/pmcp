import assert from "node:assert/strict";
import {test} from "node:test";
import {WorkerInstance} from "../../src/application/WorkerInstance.ts";
const request=()=>new Request("https://pmcp.example/mcp");
test("one completed application per instance; concurrent startup fails closed",async()=>{
  let starts=0,calls=0,finish;
  const app={async fetch(){calls++;return new Response("ok");},async close(){}};
  const instance=new WorkerInstance(async()=>{starts++;await new Promise(r=>finish=r);return app;});
  const first=instance.fetch(request(),{},"192.0.2.1");
  assert.equal((await instance.fetch(request(),{},"192.0.2.1")).status,503);
  finish();
  assert.equal((await first).status,200);
  assert.equal((await instance.fetch(request(),{},"192.0.2.1")).status,200);
  assert.equal(starts,1);assert.equal(calls,2);
});
test("failed startup is sanitized and may retry; separate instances own separate applications",async()=>{
  let starts=0;
  const create=async()=>{const id=++starts;if(id===1)throw Error("secret");return {async fetch(){return new Response(String(id));},async close(){}};};
  const a=new WorkerInstance(create),b=new WorkerInstance(create);
  const failed=await a.fetch(request(),{},"192.0.2.1");
  assert.equal(failed.status,503);assert.equal(await failed.text(),"Service unavailable.");
  assert.equal(await (await a.fetch(request(),{},"192.0.2.1")).text(),"2");
  assert.equal(await (await b.fetch(request(),{},"192.0.2.1")).text(),"3");
});
test("cancelled startup never exposes the application",async()=>{
  const abort=new AbortController();let closed=0;
  const instance=new WorkerInstance(async()=>{abort.abort();return {async fetch(){assert.fail("dispatch");},async close(){closed++;}};});
  assert.equal((await instance.fetch(new Request("https://pmcp.example/mcp",{signal:abort.signal}),{},"192.0.2.1")).status,503);
  assert.equal(closed,1);
});
