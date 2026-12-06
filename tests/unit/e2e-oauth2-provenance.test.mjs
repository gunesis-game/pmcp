import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyAccess,classifyCalls,classifyRefresh,toolNames} from '../fixtures/e2e-oauth2/provenance.mjs';
const metadata='https://synthetic.example/.well-known/cloudflare-access-protected-resource/';
const rpc=(result,change={})=>({status:200,redirected:false,body:JSON.stringify({jsonrpc:'2.0',id:1,result,...change})});
// The same message as the SDK's single SSE event.
const sse=response=>({...response,contentType:'text/event-stream',body:'event: message\ndata: '+response.body+'\n\n'});
const admission=rpc({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'pmcp',version:'1.0.0'}});
const rejection={status:401,challenge:'Bearer error="invalid_token", resource_metadata="'+metadata+'"',redirected:false};
test('admission is a real MCP initialize answered by the PMCP server',()=>assert.equal(classifyAccess(admission,metadata),'worker-admitted'));
test('the SDK\'s single SSE event is read as the same answer; anything but one data line fails closed',()=>{
  assert.equal(classifyAccess(sse(admission),metadata),'worker-admitted');
  assert.equal(classifyAccess({...sse(admission),contentType:'text/event-stream; charset=utf-8'},metadata),'worker-admitted');
  const list=sse(rpc({tools:toolNames.map(name=>({name}))})),call=sse(rpc({content:[{type:'text',text:'guide'}]}));
  assert.equal(classifyCalls(list,call),'mcp-calls-passed');
  const twice={...sse(admission),body:sse(admission).body+sse(admission).body};
  for(const response of [twice,{...sse(admission),body:'event: message\n\n'},{...admission,contentType:'text/event-stream'}])
    assert.equal(classifyAccess(response,metadata),'unexpected');
});
test('a gated 503, another server, an error or a redirect fails closed',()=>{
  for(const response of [{status:503,body:'Request unavailable.',cacheControl:'no-store',redirected:false},
    {...admission,redirected:true},{...admission,body:'not json'},
    rpc({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'other'}}),
    rpc({protocolVersion:'2025-11-25',capabilities:{},serverInfo:{name:'pmcp'}}),
    rpc(undefined,{error:{code:-32600,message:'x'}})])assert.equal(classifyAccess(response,metadata),'unexpected');
});
test('MCP calls need exactly the five tools and a successful search_guide call',()=>{
  const list=rpc({tools:toolNames.map(name=>({name}))}),call=rpc({content:[{type:'text',text:'guide'}]});
  assert.equal(classifyCalls(list,call),'mcp-calls-passed');
  assert.equal(classifyCalls(rpc({tools:toolNames.slice(1).map(name=>({name}))}),call),'mcp-calls-failed');
  assert.equal(classifyCalls(list,rpc({content:[{type:'text',text:'x'}],isError:true})),'mcp-calls-failed');
  assert.equal(classifyCalls(list,rpc({content:[]})),'mcp-calls-failed');
  assert.equal(classifyCalls(list,{status:401,redirected:false}),'mcp-calls-failed');
});
test('Access rejection requires exact metadata pointer and invalid token',()=>assert.equal(classifyAccess(rejection,metadata),'access-rejected'));
test('generic 401 and mismatched challenge fail closed',()=>{
  for(const challenge of ['',rejection.challenge.replace('invalid_token','invalid_request'),rejection.challenge.replace('synthetic.example','other.example'),rejection.challenge+', error="invalid_token"'])assert.equal(classifyAccess({...rejection,challenge},metadata),'unexpected');
});
test('accepts the observed Cloudflare challenge shape for the exact MCP metadata pointer',()=>{
  const pointer=metadata+'mcp';
  const challenge='Bearer realm="OAuth", error="invalid_token", error_description="Missing or invalid access token", resource_metadata="'+pointer+'"';
  assert.equal(classifyAccess({...rejection,challenge},pointer),'access-rejected');
  assert.equal(classifyAccess({...rejection,challenge},metadata),'unexpected');
  for (const bad of [
    challenge+',' , challenge+', error="invalid_token"',
    challenge.replace('Bearer ','Basic '),
    challenge.replace('resource_metadata=','resource-meta='),
    challenge.replace('invalid_token','insufficient_scope'),
    challenge+', Basic realm="other"',
    challenge.replace('Missing or invalid access token','Missing or invalid access token\n'),
  ]) assert.equal(classifyAccess({...rejection,challenge:bad},pointer),'unexpected');
});
test('refresh requires explicit invalid_grant without issued credentials',()=>{
  const response={status:400,redirected:false,body:{error:'invalid_grant'}};
  assert.equal(classifyRefresh(response),'invalid_grant');
  for(const change of [{status:200},{redirected:true},{body:{error:'invalid_grant',access_token:'synthetic'}},{body:null}])assert.equal(classifyRefresh({...response,...change}),'ambiguous');
});
