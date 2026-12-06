import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {phase86Entry} from '../../scripts/phase86-live.mjs';
import {workflowMailboxFingerprint} from '../../scripts/phase86-access-api.mjs';
import {redirect} from '../fixtures/phase86-client-wire.mjs';

const entry=fileURLToPath(new URL('../../scripts/phase86-live.mjs',import.meta.url));

test('Phase 86 manual entry dry mode runs synthetic boundaries only',()=>{
  const result=spawnSync(process.execPath,[entry,'dry'],{encoding:'utf8',env:{},timeout:10000});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),'phase86-dry-pass');
  assert.equal(result.stderr,'');
});

test('Phase 86 manual entry rejects missing, unknown or additional mode arguments',async()=>{
  for(const args of [[],['other'],['dry','live'],['--help']]){
    assert.deepEqual(await phase86Entry(args),{exitCode:2,message:'phase86-invalid-mode'});
  }
});

test('signin and live outside the reviewed controller job invoke no boundary',async()=>{
  let calls=0;
  const fail=()=>{calls++;throw Error('unexpected');};
  const dependencies={simulate:fail,project:fail,signin:{reader:fail,boundaries:fail,qualify:fail,send:fail},
    live:{reader:fail,boundaries:fail,execute:fail,write:fail}};
  for(const mode of ['signin','live'])for(const patch of [{GITHUB_JOB:'recovery'},{RUNNER_OS:'Linux'},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_EVENT_NAME:'push'},{PMCP_PHASE86_RECOVERY_TOKEN:'synthetic'}]){
    assert.deepEqual(await phase86Entry([mode],{...dependencies,env:{...controllerEnv(),...patch}}),
      {exitCode:2,message:'phase86-live-context-rejected'});
  }
  for(const [mode,message] of [['signin','phase86-live-context-rejected'],['live','phase86-live-context-rejected']]){
    const result=spawnSync(process.execPath,[entry,mode],{encoding:'utf8',env:{},timeout:10000});
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.equal(result.stderr.trim(),message);
  }
  assert.equal(calls,0);
});

const version='11111111-2222-4333-8444-555555555555';
function controllerEnv(){
  return {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',
    GITHUB_REPOSITORY:'gunesis-game/pmcp',GITHUB_JOB:'live',RUNNER_OS:'Windows',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_SHA:'a'.repeat(40),PMCP_PHASE86_APPROVED_VERSION:version,
    PMCP_PHASE86_APPROVED_ADMITTED:workflowMailboxFingerprint,PMCP_PHASE86_PREFLIGHT_TOKEN:'fixture-token',
    PMCP_PHASE86_GMAIL_ADDRESS:'phase86.fixture@gmail.com',PMCP_PHASE86_GMAIL_APP_PASSWORD:'aaaa bbbb cccc dddd'};
}
const secretKeys=['PMCP_PHASE86_PREFLIGHT_TOKEN','PMCP_PHASE86_GMAIL_ADDRESS','PMCP_PHASE86_GMAIL_APP_PASSWORD'];
const qualified=(patch={})=>({mode:'signin',callback:'received',code:'discarded-unexchanged',browser:'destroyed',
  assertion:'gmail-email-claim',dispatch:{dispatches:7,maxLatenessMs:12},...patch});

test('signin compares Cloudflare with the approved snapshot and reports only a fixed status',async()=>{
  const env=controllerEnv();
  const seen={};
  const signin={
    reader:({env:readerEnv,approvedVersion})=>{
      assert.equal(readerEnv,env);
      seen.version=approvedVersion;
      return async()=>({});
    },
    boundaries:({preflight,mode})=>{
      assert.equal(mode,'signin');
      seen.preflight=preflight;
      return {preflight,authorizeBrowser:()=>{},destroy:()=>true};
    },
    send:'send',
    qualify:async boundaries=>{
      assert.equal(boundaries.send,'send');
      // The comparison is the real live preflight: an empty observation is refused.
      assert.equal(await boundaries.preflight({redirect}),false);
      assert.equal(typeof boundaries.report,'function');
      return qualified();
    },
  };
  const reports=[];
  assert.deepEqual(await phase86Entry(['signin'],{env,signin:{...signin,report:label=>reports.push(label)}}),
    {exitCode:0,message:'phase86-signin-pass'});
  assert.deepEqual(reports,['dispatch-max-lateness-under-50ms']);
  assert.equal(seen.version,version);
  for(const key of secretKeys)assert.equal(Object.hasOwn(env,key),false,key);
});

test('signin fails closed on a malformed snapshot, a boundary error or an unexpected result',async()=>{
  const ok={reader:()=>async()=>({}),boundaries:({preflight})=>({preflight}),send:'send',
    qualify:async()=>qualified()};
  for(const [patch,signin] of [
    [{PMCP_PHASE86_APPROVED_ADMITTED:'c'.repeat(64)},ok],
    [{PMCP_PHASE86_APPROVED_VERSION:'latest'},ok],
    [{},{...ok,boundaries:()=>{throw Error('phase86.fixture@gmail.com');}}],
    [{},{...ok,qualify:async()=>{throw Error('private');}}],
    [{},{...ok,qualify:async()=>qualified({code:'exchanged'})}],
    // Stage 3: the email claim and the dispatch schedule are part of the qualification.
    [{},{...ok,qualify:async()=>qualified({assertion:undefined})}],
    [{},{...ok,qualify:async()=>qualified({dispatch:undefined})}],
    [{},{...ok,qualify:async()=>qualified({dispatch:{dispatches:6,maxLatenessMs:12}})}],
    [{},{...ok,qualify:async()=>qualified({dispatch:{dispatches:7,maxLatenessMs:251}})}],
    [{},{...ok,qualify:async()=>qualified({dispatch:{dispatches:7,maxLatenessMs:1.5}})}],
  ]){
    const env={...controllerEnv(),...patch};
    assert.deepEqual(await phase86Entry(['signin'],{env,signin}),{exitCode:1,message:'phase86-signin-failed'});
    for(const key of secretKeys)assert.equal(Object.hasOwn(env,key),false,key);
  }
});

test('Phase 86 dry entry fails closed and never prints boundary exceptions or evidence',async()=>{
  const failure={exitCode:1,message:'phase86-dry-failed'};
  assert.deepEqual(await phase86Entry(['dry'],{simulate:()=>{throw Error('synthetic-private-value');}}),failure);
  const base={mode:'synthetic-only',authorization:'not-used',outcome:'simulated-pass',
    preflight:true,cleanup:{revocation:true,destruction:true},assessmentRequired:false};
  for(const patch of [{mode:'live'},{authorization:'used'},{outcome:'failed'},
    {preflight:false},{cleanup:{revocation:true,destruction:false}},{assessmentRequired:true}]){
    assert.deepEqual(await phase86Entry(['dry'],{simulate:()=>({}),project:()=>({...base,...patch})}),failure);
  }
});

const credentialContext = {
  GITHUB_ACTIONS:'true',
  GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_REF:'refs/heads/main',
  GITHUB_REPOSITORY:'gunesis-game/pmcp',
};
const fixtureCredentials = {
  PMCP_PHASE86_GMAIL_ADDRESS:'phase86.fixture@gmail.com',
  PMCP_PHASE86_GMAIL_APP_PASSWORD:'aaaa bbbb cccc dddd',
};

test('credential binding checks the shared Gmail input format and clears both environment values', async () => {
  const valid = {...credentialContext, ...fixtureCredentials};
  assert.deepEqual(await phase86Entry(['credentials'], {env:valid}),
    {exitCode:0, message:'phase86-credential-binding-pass'});
  assert.deepEqual(valid, credentialContext);

  for (const patch of [
    {PMCP_PHASE86_GMAIL_ADDRESS:''},
    {PMCP_PHASE86_GMAIL_APP_PASSWORD:''},
    {PMCP_PHASE86_GMAIL_APP_PASSWORD:'invalid-mailbox-password'},
  ]) {
    const env = {...credentialContext, ...fixtureCredentials, ...patch};
    assert.deepEqual(await phase86Entry(['credentials'], {env}),
      {exitCode:1, message:'phase86-credential-binding-failed'});
    assert.deepEqual(env, credentialContext);
  }
});

test('credential binding refuses push, branch and other repository contexts before reading secrets', async () => {
  for (const patch of [
    {GITHUB_ACTIONS:'false'},
    {GITHUB_EVENT_NAME:'push'},
    {GITHUB_REF:'refs/heads/other'},
    {GITHUB_REPOSITORY:'other/pmcp'},
  ]) {
    const env = {...credentialContext, ...patch};
    for (const key of Object.keys(fixtureCredentials)) {
      Object.defineProperty(env, key, {get() { throw Error('unexpected secret read'); }});
    }
    assert.deepEqual(await phase86Entry(['credentials'], {env}),
      {exitCode:2, message:'phase86-credential-context-rejected'});
  }
});

test('credential binding command emits only fixed status and leaves signin and live blocked', () => {
  const env = {...credentialContext, ...fixtureCredentials};
  for (const [args, status, stdout, stderr] of [
    [['credentials'], 0, 'phase86-credential-binding-pass', ''],
    [['signin'], 2, '', 'phase86-live-context-rejected'],
    [['live'], 2, '', 'phase86-live-context-rejected'],
  ]) {
    const result = spawnSync(process.execPath, [entry, ...args], {encoding:'utf8', env, timeout:10000});
    assert.equal(result.status, status);
    assert.equal(result.stdout.trim(), stdout);
    assert.equal(result.stderr.trim(), stderr);
  }
});

test('live runs the composition with the approved preflight and writes only the projected S6 evidence',async()=>{
  const env={...controllerEnv(),GITHUB_OUTPUT:'output'};
  const digests=['b'.repeat(64),'c'.repeat(64),'e'.repeat(64)];
  let reads=0;
  const written=[];
  const report=()=>{};
  const live={report,
    reader:({approvedVersion})=>{assert.equal(approvedVersion,version);return async()=>({configurationDigest:digests[reads++],clockOffset:reads});},
    // The sign-in stage labels reach the boundaries, as in signin mode.
    boundaries:({preflight,mode,report:stage})=>{assert.equal(mode,'live');assert.equal(stage,report);return {preflight};},
    execute:async({preflight})=>{
      assert.equal(await preflight({redirect}),false);
      assert.equal(await preflight({redirect}),false);
      return {client:{clientId:'phase86.fixture@gmail.com'},evidence:{outcome:'simulated-pass',cleanup:true,destroyed:true}};
    },
    write:async(path,text)=>written.push([path,text]),
  };
  assert.deepEqual(await phase86Entry(['live'],{env,live}),{exitCode:0,message:'phase86-live-pass'});
  assert.equal(written.length,1);
  const [path,text]=written[0];
  assert.equal(path,'output');
  assert.ok(text.startsWith('evidence={') && text.endsWith('}\n') && text.split('\n').length===2);
  const evidence=JSON.parse(text.slice('evidence='.length));
  // Before is the first preflight read, after is a read once the run ended.
  assert.deepEqual(evidence.configuration,{before:digests[0],after:digests[2]});
  assert.equal(evidence.clockOffset,1);
  assert.equal(evidence.client.id,'unrecognised-format');
  assert.ok(!text.includes('@'));
  for(const key of secretKeys)assert.equal(Object.hasOwn(env,key),false,key);
});

test('a failed or throwing live run still records its evidence and exits 1',async()=>{
  for(const execute of [async()=>({evidence:{outcome:'failed',failure:'probe'}}),async()=>{throw Error('private');}]){
    const written=[];
    const env={...controllerEnv(),GITHUB_OUTPUT:'output'};
    assert.deepEqual(await phase86Entry(['live'],{env,live:{reader:()=>async()=>({}),boundaries:()=>({}),execute,
      write:async(path,text)=>written.push(text)}}),{exitCode:1,message:'phase86-live-failed'});
    assert.equal(written.length,1);
    assert.equal(JSON.parse(written[0].slice(9)).outcome,'failed');
    assert.ok(!written[0].includes('private'));
  }
  const env={...controllerEnv(),GITHUB_OUTPUT:'output',PMCP_PHASE86_APPROVED_VERSION:'latest'};
  assert.deepEqual(await phase86Entry(['live'],{env,live:{reader:()=>assert.fail(),write:()=>assert.fail()}}),
    {exitCode:1,message:'phase86-live-failed'});
  for(const key of secretKeys)assert.equal(Object.hasOwn(env,key),false,key);
});

test('the S2 drill passes only as an ambiguous issuance with the browser destroyed, and records its evidence',async()=>{
  const ambiguous=(destroyed=true)=>({client:{clientId:'phase86.fixture@gmail.com'},
    evidence:{outcome:'failed',failure:'ambiguous-issuance',cleanup:false,destroyed}});
  const drillRun=async(result,drill='ambiguous-issuance')=>{
    const written=[];
    const seen=[];
    const env={...controllerEnv(),GITHUB_OUTPUT:'output',PMCP_PHASE86_DRILL:drill};
    const outcome=await phase86Entry(['live'],{env,live:{reader:()=>async()=>({configurationDigest:'b'.repeat(64),clockOffset:0}),
      boundaries:({preflight})=>({preflight}),execute:async options=>{seen.push(options.drill);return result;},
      write:async(path,text)=>written.push(text)}});
    for(const key of secretKeys)assert.equal(Object.hasOwn(env,key),false,key);
    return {outcome,seen,written};
  };
  const passed=await drillRun(ambiguous());
  assert.deepEqual(passed.outcome,{exitCode:0,message:'phase86-live-s2-drill'});
  assert.deepEqual(passed.seen,['ambiguous-issuance']);
  assert.equal(passed.written.length,1);
  assert.equal(JSON.parse(passed.written[0].slice(9)).failure,'ambiguous-issuance');
  // Any other result of a drill run fails: a lingering browser, a clean pass or another failure.
  for(const result of [ambiguous(false),
    {client:{clientId:'phase86.fixture@gmail.com'},evidence:{outcome:'simulated-pass',cleanup:true,destroyed:true}},
    {client:null,evidence:{outcome:'failed',failure:'baseline',cleanup:true,destroyed:true}}]){
    assert.deepEqual((await drillRun(result)).outcome,{exitCode:1,message:'phase86-live-failed'});
  }
  // A run without the drill never passes the drill to the composition.
  const plain=await drillRun(ambiguous(),'');
  assert.deepEqual(plain.seen,[undefined]);
  assert.deepEqual(plain.outcome,{exitCode:1,message:'phase86-live-failed'});
  // An unknown drill value stops before any provider read.
  const env={...controllerEnv(),GITHUB_OUTPUT:'output',PMCP_PHASE86_DRILL:'runner-loss'};
  assert.deepEqual(await phase86Entry(['live'],{env,live:{reader:()=>assert.fail(),execute:()=>assert.fail(),write:()=>assert.fail()}}),
    {exitCode:1,message:'phase86-live-failed'});
});
