import assert from "node:assert/strict";
import {test} from "node:test";
import {NodeHttpListener} from "../../src/transport/NodeHttpListener.ts";

test("native loopback listener bounds input and ignores forwarded identity",async()=>{
 let calls=0,closed=0;
 const listener=new NodeHttpListener({
   async fetch(request,peer){
     calls++;
     assert.equal(peer,"127.0.0.1");
     assert.equal(request.url,"https://pmcp.example/mcp");
     assert.equal(request.headers.get("x-forwarded-for"),null);
     assert.equal(await request.text(),"hello");
     return new Response("ok");
   },
   close(){closed++;}
 },"https://pmcp.example/mcp");
 try{
   const port=await listener.listen(0);
   const url="http://127.0.0.1:"+port+"/mcp";
   const response=await fetch(url,{method:"POST",headers:{"x-forwarded-for":"203.0.113.1"},body:"hello"});
   assert.equal(await response.text(),"ok");
   assert.equal(response.headers.get("cache-control"),"no-store");
   assert.equal((await fetch(url,{method:"POST",body:"x".repeat(262145)})).status,413);
   assert.equal(calls,1);
 }finally{await listener.close();await listener.close();}
 assert.equal(closed,1);
});
test("shutdown waits for application work even after disconnect",async()=>{
 let release,started,closed=false;
 const begin=new Promise(resolve=>{started=resolve;});
 const gate=new Promise(resolve=>{release=resolve;});
 const listener=new NodeHttpListener({async fetch(){started();await gate;return new Response("done");},close(){closed=true;}},"https://pmcp.example/mcp");
 const port=await listener.listen(0);
 const controller=new AbortController();
 const work=fetch("http://127.0.0.1:"+port+"/mcp",{method:"POST",body:"x",signal:controller.signal}).catch(()=>undefined);
 await begin;
 controller.abort();
 const shutdown=listener.close();
 assert.equal(closed,false);
 release();
 await work;await shutdown;
 assert.equal(closed,true);
});
