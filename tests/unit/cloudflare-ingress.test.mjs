import assert from "node:assert/strict";
import {test} from "node:test";
import {CloudflareIngress} from "../../src/transport/CloudflareIngress.ts";
import worker from "../../worker.ts";
const resource="https://pmcp.example/mcp";
const env={PMCP_RESOURCE_URL:resource,PMCP_FREE_TIER_VERIFIED:"true"};
const edge=(url=resource,headers={"cf-connecting-ip":"192.0.2.1"},method="GET")=>Object.assign(new Request(url,{headers,method}),{cf:{colo:"TEST"}});
test("Cloudflare entry point rejects unconfigured startup",async()=>{
  assert.equal((await worker.fetch(edge(),{})).status,503);
});
test("Cloudflare ingress rejects invalid routes, methods and peer metadata before startup",async()=>{
  const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected startup");}});
  for(const [request,config,status] of [
    [edge(),{},503],
    [edge("https://other.example/mcp"),env,400],
    [edge("https://pmcp.example/unknown"),env,404],
    [edge(resource,undefined,"PUT"),env,405],
    [new Request(resource,{headers:{"cf-connecting-ip":"192.0.2.1"}}),env,503],
    [edge(resource,{}),env,503],
    [edge(resource,{"cf-connecting-ip":"192.0.2.1, 192.0.2.2"}),env,503],
    [edge(resource,{"cf-connecting-ip":"invalid"}),env,503]
  ])assert.equal((await ingress.fetch(request,config)).status,status);
});
test("Cloudflare ingress uses edge peer and groups marked Worker subrequests",async()=>{
  const peers=[];
  const ingress=new CloudflareIngress({async fetch(request,config,peer){assert.equal(config,env);peers.push(peer);return new Response("ok");}});
  assert.equal((await ingress.fetch(edge(resource,{"cf-connecting-ip":"192.0.2.1","x-forwarded-for":"192.0.2.9"}),env)).status,200);
  assert.equal((await ingress.fetch(edge(resource,{"cf-connecting-ip":"2001:0db8:0:0:0:0:0:1"}),env)).status,200);
  for(const ip of ["192.0.2.4","192.0.2.5"])assert.equal((await ingress.fetch(edge(resource,{"cf-connecting-ip":ip,"cf-worker":"example.org"}),env)).status,200);
  assert.deepEqual(peers,["192.0.2.1","2001:db8::1","2a06:98c0:3600::103","2a06:98c0:3600::103"]);
});

test("native Access audience is passed per invocation, never derived from request headers",async()=>{
  const observed=[];
  const ingress=new CloudflareIngress({async fetch(request,config,peer,audience){observed.push(audience);return new Response("ok");}});
  const request=()=>edge(resource,{"cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":"synthetic","cf-access-aud":"spoof"});
  await Promise.all([ingress.fetch(request(),env,"a"),ingress.fetch(request(),env,"b"),ingress.fetch(request(),env)]);
  assert.deepEqual(observed,["a","b",undefined]);
});

test("stale temporary acceptance bindings cannot bypass disabled production ingress",async()=>{
  const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected startup");}});
  for(const flag of [undefined,"false","TRUE",""]){
    for(const mode of [undefined,"mcp"]){
      const config={...env,PMCP_FREE_TIER_VERIFIED:flag,PMCP_AUTH_ACCEPTANCE_UNTIL:String(Date.now()+600000),PMCP_AUTH_ACCEPTANCE_MODE:mode};
      for(const method of ["GET","POST","DELETE"]){
        const response=await ingress.fetch(edge(resource,{"cf-connecting-ip":"192.0.2.1","cf-access-jwt-assertion":"synthetic"},method),config,"a".repeat(64));
        assert.equal(response.status,503);
        assert.equal(response.headers.get("cache-control"),"no-store");
        assert.equal(await response.text(),"Request unavailable.");
      }
    }
  }
});


test("Cloudflare ingress rejects origin OAuth discovery before startup",async()=>{
  const ingress=new CloudflareIngress({async fetch(){assert.fail("unexpected startup");}});
  for(const method of ["GET","POST","DELETE"]){
    const response=await ingress.fetch(edge("https://pmcp.example/.well-known/oauth-protected-resource/mcp",undefined,method),env,"a".repeat(64));
    assert.equal(response.status,404);
    assert.equal(response.headers.get("cache-control"),"no-store");
    assert.equal(await response.text(),"Request unavailable.");
  }
});
