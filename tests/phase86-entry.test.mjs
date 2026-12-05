import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {phase86Entry} from '../scripts/phase86-live.mjs';

const entry=fileURLToPath(new URL('../scripts/phase86-live.mjs',import.meta.url));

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
