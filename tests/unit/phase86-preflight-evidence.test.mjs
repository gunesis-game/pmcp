import assert from 'node:assert/strict';
import {test} from 'node:test';
import {qualifiedCiNote,composeCiNote,testCounts} from '../../scripts/ci/evidence-note.mjs';
import {dryEvidence} from '../../scripts/phase86-dry-evidence.mjs';
import {simulate} from '../fixtures/phase86-harness.mjs';
import {reducedEvidence} from '../fixtures/phase86-evidence.mjs';

const sha='a'.repeat(40),repo='gunesis-game/pmcp';
const env={GITHUB_SHA:sha,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'push',GITHUB_WORKFLOW:'CI',GITHUB_RUN_ID:'123',
  GITHUB_RUN_ATTEMPT:'1',GITHUB_SERVER_URL:'https://github.com',GITHUB_REPOSITORY:repo};
const summary=(tests)=>['tests','pass'].map(k=>'ℹ '+k+' '+tests).concat(['fail','cancelled','skipped','todo'].map(k=>'ℹ '+k+' 0')).join('\n');
const counts=[testCounts(summary(300)),testCounts(summary(21))];
const compose=()=>composeCiNote({env,counts,audit:'\nNo known vulnerabilities found\n',pnpm:'12.24.0',recorded:'2026-12-05T09:16:23.592Z'});
const note=process.version==='v26.13.1'?compose():compose().replace(/^toolchain: .*$/m,'toolchain: node v26.13.1, pnpm 12.24.0');

test('CI evidence writer requires a complete passing test summary and the CI workflow',()=>{
  assert.match(note,/^PMCP CI evidence v2\n/);
  assert.match(note,/\ntests: tests 321, pass 321, fail 0, cancelled 0, skipped 0, todo 0\n/);
  assert.throws(()=>testCounts(summary(3).replace('ℹ fail 0','ℹ fail 1')),/Unexpected test summary/);
  assert.throws(()=>testCounts(summary(3).replace('ℹ todo 0','')),/Missing test summary/);
  assert.throws(()=>composeCiNote({env:{...env,GITHUB_WORKFLOW:'Other'},counts,audit:'ok',pnpm:'12.24.0'}),/Unexpected workflow/);
  assert.throws(()=>composeCiNote({env,counts,audit:'\n',pnpm:'12.24.0'}),/Missing audit output/);
});

test('Phase 86 CI preflight accepts a complete exact ordinary main CI note',()=>{
  assert.equal(qualifiedCiNote(note,sha,repo),true);
  assert.equal(qualifiedCiNote(note+'\n\nPMCP Phase 86 dry evidence v1\nsynthetic-only',sha,repo),true);
  assert.equal(qualifiedCiNote(note.replaceAll('\n','\r\n'),sha,repo),true);
});

test('Phase 86 CI preflight rejects drift, partial, mismatched and failed records',()=>{
  for(const bad of [note.replace(sha,'b'.repeat(40)),note.replace('refs/heads/main','refs/heads/other'),
    note.replace('event: push','event: pull_request'),note.replace('pass 321','pass 320'),
    note.replace('fail 0','fail 1'),note.replace('skipped 0','skipped 1'),
    note.replace('v26.13.1','v26.13.2'),note.replace('No known vulnerabilities found','vulnerability'),
    note.replace('2026-12-05T09:16:23.592Z','2026-99-99T09:16:23.592Z'),
    note.split('\n').slice(0,7).join('\n'),note.replace('PMCP CI evidence v2','PMCP CI evidence v1'),
    note.replace('workflow: CI','workflow: PMCP CI'),note.replace('Windows integration tests','')]){
    assert.equal(qualifiedCiNote(bad,sha,repo),false);
  }
  assert.equal(qualifiedCiNote(note,sha,'other/repo'),false);
});

test('Phase 86 dry evidence accepts only the complete expected synthetic projection',async()=>{
  const projected=reducedEvidence(await simulate({singlePrincipal:true,inactive:true,configVerified:true,clockVerified:true,cleanupReady:true}));
  const result=dryEvidence(projected);
  assert.equal(result.outcome,'simulated-pass');
  assert.equal(result.probes.length,6);
  assert.equal(Object.hasOwn(result,'fingerprints'),false);
  for(const mutate of [
    v=>v.token='secret',v=>v.cleanup.raw='secret',v=>v.fingerprints.access='eyJheader.eyJpayload.signature',
    v=>v.liveEvidence.client='secret',v=>v.probes[0].result='secret',
    v=>v.probes.pop(),v=>v.criteria.S4='passed',v=>v.outcome='failed'
  ]){
    const copy=structuredClone(projected);mutate(copy);
    assert.throws(()=>dryEvidence(copy),/^Error: phase86-evidence-rejected$/);
  }
});
