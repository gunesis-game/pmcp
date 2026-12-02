import test from "node:test";
import assert from "node:assert/strict";
import {MockOAuthAcceptance} from "./fixtures/mock-oauth-acceptance.mjs";
import {MockBrowserTransaction} from "./fixtures/mock-browser-transaction.mjs";
import {MockAsyncBrowserTransaction} from "./fixtures/mock-async-browser-transaction.mjs";
import {MockOAuthTransport} from "./fixtures/mock-oauth-transport.mjs";
import {s256} from "./fixtures/mock-web-crypto-pkce.mjs";
import {MockExclusiveLocks} from "./fixtures/mock-exclusive-locks.mjs";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {CloudflareAssertionVerifier} from "../src/security/CloudflareAssertionVerifier.ts";
import {IdentityPermissions} from "../src/security/IdentityPermissions.ts";
import {TrustedJwt} from "../src/security/TrustedJwt.ts";
const resource="https://pmcp.gunesis.net/mcp";
function storage(){const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
function fixture(admission){
 let now=1000,revoked=false,expectedChallenge;
 const local=storage(),session=storage(),calls=[];
 const clock=()=>now,deadline=500000,locks=new MockExclusiveLocks();
 const transport=new MockOAuthTransport(async(kind,data)=>{
  calls.push(kind);
  const envelope=(status,body,extra={})=>({status,body,contentType:"application/json",redirected:false,cors:true,...extra});
  if(kind==="register")return envelope(201,JSON.stringify({client_id:"synthetic-client"}));
  if(kind==="exchange"){
   assert.equal(session.map.size,0);
   assert.equal(await s256(data.code_verifier),expectedChallenge);
   return envelope(200,JSON.stringify({access_token:"synthetic-original-access",refresh_token:"synthetic-original-refresh",token_type:"Bearer",expires_in:900}));
  }
  if(kind==="bearer"){
   assert.equal(data.credentials,"omit");assert.equal(data.redirect,"error");
   if(revoked||data.authorization!=="Bearer synthetic-original-access")return envelope(401,"INVALID_TOKEN",{bearerRejection:true});
   // No positive envelope without actual independently verified admission.
   if(!admission)return envelope(503,"ADMISSION_UNAVAILABLE");
   if(!await admission())return envelope(503,"ADMISSION_UNAVAILABLE");
   return envelope(200,"AUTH_VERIFIED",{assertionVerified:true});
  }
  if(kind==="revoke"){assert.equal(data.token,"synthetic-original-refresh");revoked=true;return envelope(200,"");}
  if(kind==="refresh"){assert.equal(data.refresh_token,"synthetic-original-refresh");return envelope(400,JSON.stringify({error:"invalid_grant"}));}
  throw Error("unexpected");
 });
 const make=(cryptoApi,cryptoTimeout=3000)=>{
  const registration=new MockBrowserTransaction({local,session,locks,clock,deadline});
  const asyncAdapter=new MockAsyncBrowserTransaction({local,session,clock,deadline,cryptoApi,locks});
  const browser={register:(...a)=>registration.register(...a),prepare:(...a)=>asyncAdapter.prepare(...a),consume:(...a)=>asyncAdapter.consume(...a),commit:(...a)=>asyncAdapter.commit(...a)};
  return new MockOAuthAcceptance({browser,asyncBrowser:true,clock,deadline,cryptoTimeout,io:(k,d)=>transport.request(k,d)});
 };
 return {make,local,session,calls,advance:n=>now+=n,challenge:c=>expectedChallenge=c};
}
function deferred(){
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const api={subtle:{async digest(...a){entered();await gate;return crypto.subtle.digest(...a);}}};
 return {api,release,started};
}
async function begin(f,m=f.make()){
 assert.equal(await m.register(true),"registered");
 const p=await m.beginAsync(true);assert.ok(p);f.challenge(p.code_challenge);
 return {m,url:resource+"?code=synthetic-code&state="+p.state};
}
test("async mock fresh callback and original credential sequence require cryptographic admission",async t=>{
 const issuer="https://test.cloudflareaccess.com",audience="a".repeat(64);
 const {privateKey,publicKey}=await generateKeyPair("RS256");
 const {privateKey:wrongKey}=await generateKeyPair("RS256");
 const jwk={...await exportJWK(publicKey),kid:"synthetic",alg:"RS256"};
 const principal=await TrustedJwt.principal(issuer,"reader");
 const verifier=new CloudflareAssertionVerifier({issuer,audience,permissions:new IdentityPermissions([principal],[])});
 const originalFetch=globalThis.fetch;
 let keyRequests=0;
 globalThis.fetch=async(url,options)=>{
  assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
  assert.equal(options.redirect,"manual");
  keyRequests++;
  return Response.json({keys:[jwk]});
 };
 try{
  const now=Math.floor(Date.now()/1000);
  const sign=(claims={},key=privateKey)=>new SignJWT({iss:issuer,aud:[audience],sub:"reader",type:"app",iat:now-60,exp:now+300,...claims})
   .setProtectedHeader({alg:"RS256",kid:"synthetic"}).sign(key);
  const valid=await sign();
  const cases=[
   ["valid",valid,audience,true],
   ["invalid signature",await sign({},wrongKey),audience,false],
   ["wrong signed audience",await sign({aud:["b".repeat(64)]}),audience,false],
   ["wrong issuer",await sign({iss:"https://other.cloudflareaccess.com"}),audience,false],
   ["expired",await sign({exp:now-1}),audience,false],
   ["unapproved principal",await sign({sub:"unknown"}),audience,false],
   ["missing trusted audience",valid,undefined,false],
   ["wrong trusted audience",valid,"b".repeat(64),false]
  ];
  for(const [name,assertion,edgeAudience,expected] of cases){
   await t.test(name,async()=>{
    let admitted=0,refused=0;
    const f=fixture(async()=>{
     const request=new Request(resource,{headers:{"cf-access-aud":audience,"cf-access-authenticated-user-email":"reader@example.invalid","cf-access-jwt-assertion":assertion}});
     let identity;
     try{identity=await verifier.verify(request.headers.get("cf-access-jwt-assertion"),edgeAudience);}
     catch(error){assert.equal(error.message,"Invalid access token");refused++;return false;}
     assert.equal(identity.principal,principal);
     assert.deepEqual(identity.scopes,["pmcp:read"]);
     admitted++;return true;
    });
    const {url}=await begin(f),m=f.make();
    assert.equal(await m.callback(url,true,u=>u===resource),"issued");
    assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
    assert.equal(await m.baseline(),expected?"baseline-passed":"containment-required");
    assert.equal(admitted,expected?1:0);
    assert.equal(refused,expected?0:1);
    assert.deepEqual(f.calls,["register","exchange","bearer","bearer","bearer"]);
    if(expected){
     assert.equal(await m.revoke(true),"revocation-acknowledged");
     assert.equal(await m.replay(),"passed");
     assert.deepEqual(f.calls,["register","exchange","bearer","bearer","bearer","revoke","bearer","refresh"]);
    }else{
     assert.equal(await m.replay(),"blocked");
    }
    assert.deepEqual([...f.local.map.values()],["consumed"]);
    assert.equal(f.session.map.size,0);
   });
  }
  assert.equal(keyRequests,1);
 }finally{globalThis.fetch=originalFetch;}
});
test("async preparation owns stage and cancellation excludes late storage writes",async()=>{
 const f=fixture(),d=deferred(),m=f.make(d.api),c=new AbortController();
 assert.equal(await m.register(true),"registered");
 const pending=m.beginAsync(true,c.signal);await d.started;
 assert.equal(m.stage,"preparation-running");
 assert.equal(await m.beginAsync(true),undefined);
 assert.equal(await m.callback(resource,true,()=>true),"blocked");
 c.abort();assert.equal(await pending,undefined);
 assert.equal(m.stage,"transaction-failed");d.release();
 await new Promise(r=>setImmediate(r));assert.equal(f.session.map.size,0);
 assert.deepEqual(f.calls,["register"]);
});
test("async callback cancellation, timeout and expiry exclude exchange after digest",async()=>{
 for(const mode of ["cancel","timeout","expiry"]){
  const f=fixture(),{url}=await begin(f),d=deferred(),m=f.make(d.api,mode==="timeout"?20:3000),c=new AbortController();
  let cleaned=0;
  const pending=m.callback(url,true,()=>{cleaned++;return true;},c.signal);
  await d.started;assert.equal(cleaned,1);assert.equal(f.session.map.size,0);
  assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
  if(mode==="cancel")c.abort();
  if(mode==="expiry"){f.advance(300000);d.release();}
  assert.equal(await pending,"callback-rejected");d.release();
  assert.equal(m.unknownGrant,false);assert.deepEqual(f.calls,["register"]);
 }
});
test("async same-instance callback uses conservative preparation deadline",async()=>{
 const f=fixture(),{m,url}=await begin(f);f.advance(300000);
 assert.equal(await m.callback(url,true,()=>true),"callback-rejected");
 assert.equal(m.unknownGrant,false);assert.deepEqual(f.calls,["register"]);
});

test("cancelled staged preparation is not eligible for fresh callback",async()=>{
 const f=fixture(),m=f.make(),c=new AbortController();
 assert.equal(await m.register(true),"registered");
 const original=f.session.setItem;
 let staged;
 f.session.setItem=(k,v)=>{original(k,v);staged=JSON.parse(v);c.abort();};
 assert.equal(await m.beginAsync(true,c.signal),undefined);
 assert.equal(staged.ready,false);
 const url=resource+"?code=synthetic-code&state="+staged.state;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.deepEqual(f.calls,["register"]);
});
test("failed physical removal spends marker and prevents later callback exchange",async()=>{
 const f=fixture(),{url}=await begin(f);
 const remove=f.session.removeItem;
 f.session.removeItem=()=>{throw Error("synthetic storage failure");};
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(f.session.map.size,1);
 assert.deepEqual([...f.local.map.values()],["consumed"]);
 f.session.removeItem=remove;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.equal(f.session.map.size,1);
 assert.deepEqual(f.calls,["register"]);
});

test("marker invalidation failure cannot suppress independent transaction removal",async()=>{
 const f=fixture(),{url}=await begin(f),write=f.local.setItem;
 f.local.setItem=()=>{throw Error("synthetic marker failure");};
 let cleaned=0;
 assert.equal(await f.make().callback(url,true,()=>{cleaned++;return true;}),"callback-rejected");
 assert.equal(cleaned,1);assert.equal(f.session.map.size,0);
 f.local.setItem=write;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.deepEqual(f.calls,["register"]);
});
test("dual primary storage failure attempts nonsecret transaction tombstone",async()=>{
 const f=fixture(),{url}=await begin(f),write=f.local.setItem,remove=f.session.removeItem;
 f.local.setItem=()=>{throw Error("synthetic marker failure");};
 f.session.removeItem=()=>{throw Error("synthetic removal failure");};
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.deepEqual([...f.session.map.values()],["invalidated"]);
 f.local.setItem=write;f.session.removeItem=remove;
 assert.equal(await f.make().callback(url,true,()=>true),"callback-rejected");
 assert.deepEqual([...f.session.map.values()],["invalidated"]);assert.deepEqual(f.calls,["register"]);
});
test("total persistent invalidation failure rejects current callback without claiming erasure",async()=>{
 const f=fixture(),{url}=await begin(f);
 const before=[...f.session.map.values()];
 const fail=()=>{throw Error("synthetic persistent storage failure");};
 f.local.setItem=fail;f.session.removeItem=fail;f.session.setItem=fail;
 let cleaned=0;
 const m=f.make();
 assert.equal(await m.callback(url,true,()=>{cleaned++;return true;}),"callback-rejected");
 assert.equal(cleaned,1);assert.equal(m.unknownGrant,false);
 assert.deepEqual([...f.session.map.values()],before);
 assert.deepEqual([...f.local.map.values()],["attempted"]);
 assert.deepEqual(f.calls,["register"]);
 // A later document after storage recovery cannot be proven safe here.
});
