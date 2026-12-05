import assert from 'node:assert/strict';
import {test} from 'node:test';
import {livePreflight,createLivePreflight} from '../scripts/phase86-live-preflight.mjs';
import {redirect} from './fixtures/phase86-client-wire.mjs';

const main='a'.repeat(40);
const callbacks=['https://dash.cloudflare.com/'+'a'.repeat(32)+'/one/access-controls/ai-controls/mcp-server/oauth-callback/pmcp',
  'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback',redirect];
const expected={main,activeVersion:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',callbacks,approved:true,mailboxFingerprint:'d'.repeat(64),admittedMailboxes:['c'.repeat(64),'d'.repeat(64)]};
const ciNote=['PMCP CI evidence v1','commit: '+main,'ref: refs/heads/main','event: push','workflow: PMCP CI',
  'run: https://github.com/gunesis-game/pmcp/actions/runs/123 (attempt 1)',
  'recorded_utc: 2026-12-05T09:16:23.592Z','toolchain: node v26.13.1, pnpm 12.24.0',
  'tests: tests 326, pass 326, fail 0, cancelled 0, skipped 0, todo 0','audit (high): No known vulnerabilities found',
  'passed steps: Windows synthetic OAuth checks, frozen install, dependency audit, Wrangler start, Turso SDK transport audit, tests, local Worker smoke, local authenticated Worker acceptance, production dry run, dependency files unchanged'].join('\n');
const observed={main,checkout:main,ciNote,activeVersion:expected.activeVersion,activeTraffic:100,
  freeTierVerified:'false',securityGateClosed:true,activationGateClosed:true,
  managedOAuth:true,dynamicRegistration:true,allowAnyLocalhost:false,allowAnyLoopback:false,
  accountMembersOnly:false,identityProvider:'onetimepin',mailboxFingerprints:['d'.repeat(64),'c'.repeat(64)],
  callbacks,workersDev:false,previewUrls:false};

test('Phase 86 live preflight requires independently approved exact state',()=>{
  assert.equal(livePreflight(expected,observed),true);
  assert.equal(livePreflight({...expected,approved:false},observed),false);
  assert.equal(livePreflight({...expected,callbacks:callbacks.slice(0,2)},observed),false);
  for(const [key,value] of Object.entries(observed)){
    const copy={...observed};delete copy[key];
    assert.equal(livePreflight(expected,copy),false,key);
  }
});
test('Phase 86 live preflight rejects drift in every critical observed field',()=>{
  const drift={main:'b'.repeat(40),checkout:'b'.repeat(40),ciNote:'invalid',activeVersion:'different',
    activeTraffic:99,freeTierVerified:'true',securityGateClosed:false,activationGateClosed:false,
    managedOAuth:false,dynamicRegistration:false,allowAnyLocalhost:true,
    allowAnyLoopback:true,accountMembersOnly:true,identityProvider:'cloudflare',mailboxFingerprints:[...expected.admittedMailboxes,'e'.repeat(64)],callbacks:[...callbacks,'https://example.invalid/'],
    workersDev:true,previewUrls:true};
  for(const [key,value] of Object.entries(drift))assert.equal(livePreflight(expected,{...observed,[key]:value}),false,key);
  assert.equal(livePreflight(expected,{...observed,callbacks:[callbacks[0],callbacks[0],redirect]}),false);
});
test('Phase 86 live preflight re-reads state and fails closed on unavailable observation',async()=>{
  let reads=0;
  const check=createLivePreflight(expected,async()=>{reads++;return reads===1?observed:{...observed,activeTraffic:50};});
  assert.equal(await check({redirect:'http://localhost/'}),false);
  assert.equal(reads,0);
  assert.equal(await check({redirect}),true);
  assert.equal(await check({redirect}),false);
  assert.equal(await createLivePreflight(expected,async()=>{throw Error('private response');})({redirect}),false);
});

 test('Phase 86 workflow identity is an ordinary member of the exact approved admitted list',()=>{
  assert.equal(livePreflight({...expected,admittedMailboxes:['d'.repeat(64)]},{...observed,mailboxFingerprints:['d'.repeat(64)]}),true);
  for(const patch of [{mailboxFingerprint:undefined},{mailboxFingerprint:'invalid'},{mailboxFingerprint:'e'.repeat(64)},
    {admittedMailboxes:undefined},{admittedMailboxes:[]},{admittedMailboxes:['c'.repeat(64)]},
    {admittedMailboxes:['d'.repeat(64),'d'.repeat(64)]},{admittedMailboxes:['d'.repeat(64),'invalid']}])
    assert.equal(livePreflight({...expected,...patch},observed),false);
  for(const patch of [{mailboxFingerprints:['d'.repeat(64)]},{mailboxFingerprints:[]},
    {mailboxFingerprints:['d'.repeat(64),'d'.repeat(64)]},{mailboxFingerprints:['d'.repeat(64),'f'.repeat(64)]},{identityProvider:'cloudflare'}])
    assert.equal(livePreflight(expected,{...observed,...patch}),false);
});
