import assert from "node:assert/strict";
import {test} from "node:test";
import {BoundedResponse} from "../../src/security/BoundedResponse.ts";

function stream(chunks){
  return new ReadableStream({start(controller){
    for(const chunk of chunks)controller.enqueue(Uint8Array.from(chunk));
    controller.close();
  }});
}

test("bounded response accepts exact byte limit and releases lock",async()=>{
  const body=stream([[1,2],[3]]);
  assert.deepEqual(await BoundedResponse.bytes(body,3),Buffer.from([1,2,3]));
  assert.equal(body.locked,false);
});

test("bounded response cancels oversized stream and releases lock",async()=>{
  let cancelled=false;
  const body=new ReadableStream({start(c){c.enqueue(Uint8Array.of(1,2,3));},cancel(){cancelled=true;}});
  assert.equal(await BoundedResponse.bytes(body,2),undefined);
  assert.equal(cancelled,true);
  assert.equal(body.locked,false);
});

test("bounded text decodes split UTF-8 and rejects malformed input",async()=>{
  const signal=new AbortController().signal;
  assert.equal(await BoundedResponse.text(stream([[0xe2],[0x82,0xac]]),3,signal),"€");
  const body=stream([[0xff]]);
  await assert.rejects(BoundedResponse.text(body,1,signal),TypeError);
  assert.equal(body.locked,false);
  await assert.rejects(BoundedResponse.text(stream([[1,2]]),1,signal),/too large/);
});

test("bounded response cancels on pre-existing abort",async()=>{
  let cancelled=false;
  const body=new ReadableStream({cancel(){cancelled=true;}});
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(BoundedResponse.bytes(body,10,controller.signal),{name:"AbortError"});
  assert.equal(cancelled,true);
  assert.equal(body.locked,false);
});

test("abort interrupts a pending stream read and awaits cancellation cleanup",async()=>{
  let started,finish;
  const reading=new Promise(resolve=>{started=resolve;});
  const cleanup=new Promise(resolve=>{finish=resolve;});
  let cancelled=false,settled=false;
  const body=new ReadableStream({
    pull(){started();},
    cancel(){cancelled=true;return cleanup;}
  },{highWaterMark:0});
  const controller=new AbortController();
  const result=BoundedResponse.bytes(body,10,controller.signal);
  const observed=assert.rejects(result,{name:"AbortError"}).then(()=>{settled=true;});
  await reading;
  controller.abort();
  assert.equal(cancelled,true);
  await Promise.resolve();
  assert.equal(settled,false);
  finish();
  await observed;
  assert.equal(body.locked,false);
});
