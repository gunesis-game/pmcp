// Test-only native browser acceptance on the existing hosted runner.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import {setTimeout as delay} from "node:timers/promises";
const sources=new Map([
 ["/peer-module.mjs",'import {MockAsyncBrowserTransaction} from "/tests/fixtures/mock-async-browser-transaction.mjs"; window.PeerAdapter=MockAsyncBrowserTransaction;'],
 ["/tests/fixtures/mock-async-browser-transaction.mjs",readFileSync(new URL("../tests/fixtures/mock-async-browser-transaction.mjs",import.meta.url),"utf8")],
 ["/tests/fixtures/mock-web-crypto-pkce.mjs",readFileSync(new URL("../tests/fixtures/mock-web-crypto-pkce.mjs",import.meta.url),"utf8")],
 ["/src/schema/StrictJson.ts",stripTypeScriptTypes(readFileSync(new URL("../src/schema/StrictJson.ts",import.meta.url),"utf8"))]
]);
const server=createServer((req,res)=>{
 const path=new URL(req.url,"http://127.0.0.1").pathname;
 res.setHeader("Cache-Control","no-store");
 res.setHeader("Referrer-Policy","no-referrer");
 res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; connect-src 'none'; frame-src 'self'; base-uri 'none'; form-action 'none'");
 if(sources.has(path)){res.setHeader("Content-Type","text/javascript");res.end(sources.get(path));}
 else if(["/start","/callback","/peer"].includes(path)){res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>Synthetic acceptance</title>");}
 else {res.statusCode=404;res.end();}
});
let driver,session;
const base="http://127.0.0.1:9515";
async function request(path,body,method=body===undefined?"GET":"POST"){
 const command=path==="/session"?"create-session":path==="/status"?"status":method==="DELETE"?"delete-session":path.endsWith("/execute/async")?"execute-async":path.split("/").at(-1);
 let response;
 try {
  response=await fetch(base+path,{method,headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 } catch(error) {
  throw Error("WebDriver transport "+(error?.name==="TimeoutError"?"timeout":"failure")+": "+command);
 }
 const result=await response.json();
 if(!response.ok||result.value?.error)throw Error("WebDriver command failed: "+command);
 return result.value;
}
async function execute(code){
 const value=await request("/session/"+session+"/execute/async",{script:"const done=arguments[arguments.length-1]; (async()=>{"+code+"})().then(done,()=>done(false));",args:[]});
 assert.equal(value,true,"Native browser assertion failed");
}
try{
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
 const origin="http://127.0.0.1:"+server.address().port;
 driver=spawn("chromedriver",["--port=9515"],{stdio:"ignore"});
 let failed=false;driver.once("error",()=>{failed=true;});
 let ready=false;
 for(let i=0;i<40&&!failed;i++){
  try{ready=(await request("/status")).ready===true;}catch{}
  if(ready)break;
  await delay(250);
 }
 assert.ok(ready,"Preinstalled ChromeDriver unavailable");
 const created=await request("/session",{capabilities:{alwaysMatch:{browserName:"chrome","goog:chromeOptions":{args:["--headless","--disable-background-networking","--disable-sync","--no-first-run","--proxy-server=http://127.0.0.1:1"]}}}});
 session=created.sessionId;
 assert.ok(session);
 await request("/session/"+session+"/timeouts",{script:15000,pageLoad:15000});
 const navigate=url=>request("/session/"+session+"/url",{url});
 await navigate(origin+"/start");
 await execute(`
 const {s256,preparePkce}=await import("/tests/fixtures/mock-web-crypto-pkce.mjs");
 const {MockAsyncBrowserTransaction}=await import("/tests/fixtures/mock-async-browser-transaction.mjs");
 if(!isSecureContext||!navigator.locks||sessionStorage!==window.sessionStorage)return false;
 if(await s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")!=="E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")return false;
 localStorage.setItem("pmcp.phase85.attempt","attempted");
 const p=await preparePkce();
 const adapter=new MockAsyncBrowserTransaction({local:localStorage,session:sessionStorage,clock:Date.now,deadline:Date.now()+60000,locks:navigator.locks});
 return await adapter.prepare({...p,state:"a".repeat(64),clientId:"synthetic-client"},true);
 `);
 console.log("PASS native Web Crypto and transaction preparation");
 await navigate(origin+"/callback?code=synthetic-code&state="+"a".repeat(64));
 await execute(`
 const {MockAsyncBrowserTransaction}=await import("/tests/fixtures/mock-async-browser-transaction.mjs");
 const data=JSON.parse(sessionStorage.getItem("pmcp.phase85.transaction"));
 if(location.search!=="?code=synthetic-code&state="+"a".repeat(64)||!data)return false;
 // Map the local synthetic callback to the adapter's fixed resource. Never navigate there.
 const href="https://pmcp.gunesis.net/mcp"+location.search;
 const cleanup=()=>{history.replaceState(null,"","/callback");return location.search==="";};
 const adapter=new MockAsyncBrowserTransaction({local:localStorage,session:sessionStorage,clock:Date.now,deadline:Date.now()+300000,locks:navigator.locks});
 const result=await adapter.consume(href,cleanup,true,data.state);
 return result?.code==="synthetic-code"&&result.verifier===data.verifier&&location.search===""&&localStorage.getItem("pmcp.phase85.attempt")==="consumed"&&sessionStorage.getItem("pmcp.phase85.transaction")===null;
 `);
 console.log("PASS fresh document consumption and local URL cleanup");
 await request("/session/"+session+"/refresh",{});
 await execute(`
 return location.search===""&&localStorage.getItem("pmcp.phase85.attempt")==="consumed"&&sessionStorage.getItem("pmcp.phase85.transaction")===null;
 `);
 console.log("PASS persistent consumption across reload");
 await execute(`
 const peer=document.createElement("iframe");
 peer.src="/peer";
 await new Promise((resolve,reject)=>{peer.onload=resolve;peer.onerror=reject;document.body.append(peer);});
 let peerDenied=false;
 await navigator.locks.request("pmcp.phase85.attempt",async lock=>{
  if(!lock)return;
  peerDenied=await peer.contentWindow.navigator.locks.request("pmcp.phase85.attempt",{mode:"exclusive",ifAvailable:true},other=>other===null);
 });
 const peerAcquired=await peer.contentWindow.navigator.locks.request("pmcp.phase85.attempt",{mode:"exclusive",ifAvailable:true},other=>other!==null);
 const shared=peer.contentWindow.localStorage.getItem("pmcp.phase85.attempt")==="consumed";
 peer.remove();
 return peerDenied&&peerAcquired&&shared;
 `);
 console.log("PASS native cross-document Web Locks and shared local storage");

 // Each case starts in a new document, with a fresh synthetic transaction.
 await navigate(origin+"/start");
 await execute(`
 const {preparePkce}=await import("/tests/fixtures/mock-web-crypto-pkce.mjs");
 const {MockAsyncBrowserTransaction}=await import("/tests/fixtures/mock-async-browser-transaction.mjs");
 const peer=document.createElement("iframe");peer.src="/peer";
 await new Promise((resolve,reject)=>{peer.onload=resolve;peer.onerror=reject;document.body.append(peer);});
 // Import into the peer realm, not the parent realm.
 const PeerAdapter=await new Promise((resolve,reject)=>{
  const module=peer.contentDocument.createElement("script");module.type="module";module.src="/peer-module.mjs";
  module.onload=()=>resolve(peer.contentWindow.PeerAdapter);module.onerror=reject;peer.contentDocument.head.append(module);
 });
 const marker="pmcp.phase85.attempt",key="pmcp.phase85.transaction";
 const options={local:localStorage,session:sessionStorage,clock:Date.now,deadline:Date.now()+60000,locks:navigator.locks};
 localStorage.setItem(marker,"attempted");
 const p=await preparePkce(), adapter=new MockAsyncBrowserTransaction(options);
 if(!await adapter.prepare({...p,clientId:"synthetic-client"},true))return false;
 // Same-origin iframe shares the top-level session storage area.
 if(peer.contentWindow.sessionStorage.getItem(key)!==sessionStorage.getItem(key))return false;
 const href="https://pmcp.gunesis.net/mcp?code=synthetic-code&state="+p.state;
 let cleaned=0,peerResult;
 const peerAdapter=new PeerAdapter({...options,local:peer.contentWindow.localStorage,session:peer.contentWindow.sessionStorage,locks:peer.contentWindow.navigator.locks});
 // Hold a native lock while the competing adapter attempts admission.
 await navigator.locks.request(marker,async lock=>{
  if(!lock)throw Error("missing lock");
  peerResult=await peerAdapter.consume(href,()=>{cleaned++;return true;},true,p.state);
  if(peerResult!==undefined||!sessionStorage.getItem(key)||localStorage.getItem(marker)!=="attempted")throw Error("competing mutation");
 });
 const ownerResult=await adapter.consume(href,()=>{cleaned++;return true;},true,p.state);
 const retry=await peerAdapter.consume(href,()=>{cleaned++;return true;},true,p.state);
 peer.remove();
 return ownerResult?.code==="synthetic-code"&&retry===undefined&&cleaned===3&&sessionStorage.getItem(key)===null&&localStorage.getItem(marker)==="consumed";
 `);
 console.log("PASS competing adapter denial and owner admission");
 for(const scenario of ["duplicate","marker-failure","removal-failure","total-failure"]){
  await navigate(origin+"/start");
  await execute(`
   const scenario=${JSON.stringify(scenario)};
   const {preparePkce}=await import("/tests/fixtures/mock-web-crypto-pkce.mjs");
   const {MockAsyncBrowserTransaction}=await import("/tests/fixtures/mock-async-browser-transaction.mjs");
   const marker="pmcp.phase85.attempt",key="pmcp.phase85.transaction";
   localStorage.setItem(marker,"attempted");sessionStorage.removeItem(key);
   const p=await preparePkce();
   const options={local:localStorage,session:sessionStorage,clock:Date.now,deadline:Date.now()+60000,locks:navigator.locks};
   if(!await new MockAsyncBrowserTransaction(options).prepare({...p,clientId:"synthetic-client"},true))return false;
   const href="https://pmcp.gunesis.net/mcp?code=synthetic-code&state="+p.state+(scenario==="duplicate"?"&code=duplicate":"");
   const originalSet=Storage.prototype.setItem,originalRemove=Storage.prototype.removeItem;
   Storage.prototype.setItem=function(k,v){
    if((scenario==="marker-failure"||scenario==="total-failure")&&this===localStorage&&k===marker)throw Error("injected");
    if(scenario==="total-failure"&&this===sessionStorage&&k===key)throw Error("injected");
    return originalSet.call(this,k,v);
   };
   Storage.prototype.removeItem=function(k){
    if((scenario==="removal-failure"||scenario==="total-failure")&&this===sessionStorage&&k===key)throw Error("injected");
    return originalRemove.call(this,k);
   };
   let result,cleaned=0;
   const cleanup=()=>{cleaned++;history.replaceState(null,"","/start");return location.search==="";};
   try{result=await new MockAsyncBrowserTransaction(options).consume(href,cleanup,true,p.state);}
   finally{Storage.prototype.setItem=originalSet;Storage.prototype.removeItem=originalRemove;}
   const before=sessionStorage.getItem(key),mark=localStorage.getItem(marker);
   const retry=await new MockAsyncBrowserTransaction(options).consume(href,cleanup,true,p.state);
   if(result!==undefined||retry!==undefined||cleaned!==2||before!==sessionStorage.getItem(key)||mark!==localStorage.getItem(marker))return false;
   if(scenario==="duplicate")return before===null&&mark==="consumed";
   if(scenario==="marker-failure")return before===null&&mark==="attempted";
   if(scenario==="removal-failure")return before!==null&&mark==="consumed";
   return before!==null&&mark==="attempted";
  `);
  console.log("PASS native negative control: "+scenario);
 }
 // Total failure deliberately leaves unchanged durable state. Do not exchange.
 await request("/session/"+session+"/refresh",{});
 await execute(`
 return localStorage.getItem("pmcp.phase85.attempt")==="attempted"&&sessionStorage.getItem("pmcp.phase85.transaction")!==null;
 `);
 console.log("PASS total invalidation failure residual state confirmed across reload");
}finally{
 if(session)try{await request("/session/"+session,undefined,"DELETE");}catch{process.exitCode=1;}
 if(driver)driver.kill();
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
