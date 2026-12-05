import assert from "node:assert/strict";
import {test} from "node:test";
import {WorkerFetchTransport} from "../../src/transport/WorkerFetchTransport.ts";
import {TransportLimits} from "../../src/transport/TransportLimits.ts";
const url="https://pmcp.example/mcp";
test("Worker transport preserves explicit peer, sanitizes forwarded headers and bounds output",async()=>{
  const transport=new WorkerFetchTransport({async fetch(request,peer,prepare){
    request=await prepare(request);
    assert.ok(request instanceof Request);
    assert.equal(peer,"192.0.2.1");
    for(const name of ["forwarded","x-forwarded-for","x-real-ip","cf-connecting-ip"])assert.equal(request.headers.has(name),false);
    assert.equal(await request.text(),"{}");
    return new Response("ok",{headers:{"Set-Cookie":"secret=x","Cache-Control":"public"}});
  }},url);
  const response=await transport.fetch(new Request(url,{method:"POST",body:"{}",headers:{forwarded:"fake","x-forwarded-for":"fake","x-real-ip":"fake","cf-connecting-ip":"fake"}}),"192.0.2.1");
  assert.equal(response.status,200);
  assert.equal(await response.text(),"ok");
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(response.headers.has("set-cookie"),false);
});
test("Worker transport rejects malformed or excessive ingress before dispatch",async()=>{
  const transport=new WorkerFetchTransport({async fetch(request,peer,prepare){
    const result=await prepare(request);assert.ok(result instanceof Response,"unexpected prepared request");return result;
  }},url);
  for(const [request,peer,status] of [
    [new Request(url),"",503],
    [new Request(url),"fake",503],
    [new Request("https://other.example/mcp"),"192.0.2.1",400],
    [new Request(url,{method:"PUT"}),"192.0.2.1",405],
    [new Request(url,{method:"POST",headers:{"content-encoding":"gzip"},body:"x"}),"192.0.2.1",415],
    [new Request(url,{method:"POST",body:"x".repeat(TransportLimits.requestBytes+1)}),"192.0.2.1",413],
    [new Request(url,{headers:{authorization:"Bearer a, Bearer b"}}),"192.0.2.1",400],
    [new Request(url,{method:"POST",headers:{"content-length":"9"},body:"x"}),"192.0.2.1",400]
  ])assert.equal((await transport.fetch(request,peer)).status,status);
});
test("Worker transport rejects oversized output and cancelled requests",async()=>{
  let calls=0;
  const transport=new WorkerFetchTransport({async fetch(request,peer,prepare){calls++;assert.ok(await prepare(request) instanceof Request);return new Response("x".repeat(TransportLimits.responseBytes+1));}},url);
  assert.equal((await transport.fetch(new Request(url),"2001:db8::1")).status,503);
  const abort=new AbortController();abort.abort();
  assert.equal((await transport.fetch(new Request(url,{signal:abort.signal}),"2001:db8::1")).status,503);
  assert.equal(calls,1);
});

test("Worker transport does not collect a body when application admission rejects it",async()=>{
  let pulls=0;
  const body=new ReadableStream({pull(){pulls++;}},{highWaterMark:0});
  const request=new Request(url,{method:"POST",body,duplex:"half"});
  const transport=new WorkerFetchTransport({async fetch(raw,peer,prepare){
    assert.equal(raw,request);assert.equal(typeof prepare,"function");
    return new Response("limited",{status:429});
  }},url);
  assert.equal((await transport.fetch(request,"192.0.2.1")).status,429);
  assert.equal(pulls,0);assert.equal(request.bodyUsed,false);
});
