import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyAccess,classifyRefresh} from './fixtures/phase86-provenance.mjs';
const metadata='https://synthetic.example/.well-known/cloudflare-access-protected-resource/';
const admission={status:503,body:'Request unavailable.',cacheControl:'no-store',redirected:false};
const rejection={status:401,challenge:'Bearer error="invalid_token", resource_metadata="'+metadata+'"',redirected:false};
test('fixed inactive Worker response signature',()=>assert.equal(classifyAccess(admission,metadata),'worker-admitted'));
test('generic 503 or redirected response fails closed',()=>{
  for(const change of [{body:'Unavailable'},{cacheControl:'public'},{redirected:true}])assert.equal(classifyAccess({...admission,...change},metadata),'unexpected');
});
test('Access rejection requires exact metadata pointer and invalid token',()=>assert.equal(classifyAccess(rejection,metadata),'access-rejected'));
test('generic 401 and mismatched challenge fail closed',()=>{
  for(const challenge of ['',rejection.challenge.replace('invalid_token','invalid_request'),rejection.challenge.replace('synthetic.example','other.example'),rejection.challenge+', error="invalid_token"'])assert.equal(classifyAccess({...rejection,challenge},metadata),'unexpected');
});
test('refresh requires explicit invalid_grant without issued credentials',()=>{
  const response={status:400,redirected:false,body:{error:'invalid_grant'}};
  assert.equal(classifyRefresh(response),'invalid_grant');
  for(const change of [{status:200},{redirected:true},{body:{error:'invalid_grant',access_token:'synthetic'}},{body:null}])assert.equal(classifyRefresh({...response,...change}),'ambiguous');
});
