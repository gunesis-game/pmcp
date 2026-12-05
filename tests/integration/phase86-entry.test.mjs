import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {phase86Entry} from '../../scripts/phase86-live.mjs';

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

test('Phase 86 signin and live refuse to invoke any boundary before qualification',async()=>{
  let calls=0;
  const dependencies={simulate:()=>{calls++;throw Error('unexpected');},project:()=>{calls++;}};
  for(const mode of ['signin','live']){
    assert.deepEqual(await phase86Entry([mode],dependencies),
      {exitCode:2,message:'phase86-live-boundaries-not-qualified'});
    const result=spawnSync(process.execPath,[entry,mode],{encoding:'utf8',env:{},timeout:10000});
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.equal(result.stderr.trim(),'phase86-live-boundaries-not-qualified');
  }
  assert.equal(calls,0);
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
    [['signin'], 2, '', 'phase86-live-boundaries-not-qualified'],
    [['live'], 2, '', 'phase86-live-boundaries-not-qualified'],
  ]) {
    const result = spawnSync(process.execPath, [entry, ...args], {encoding:'utf8', env, timeout:10000});
    assert.equal(result.status, status);
    assert.equal(result.stdout.trim(), stdout);
    assert.equal(result.stderr.trim(), stderr);
  }
});
