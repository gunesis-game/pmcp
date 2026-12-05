import assert from 'node:assert/strict';
import {test} from 'node:test';
import {qualifiedCiNote} from '../scripts/phase86-ci-note.mjs';
import {dryEvidence} from '../scripts/phase86-dry-evidence.mjs';
import {simulate} from './fixtures/phase86-harness.mjs';
import {reducedEvidence} from './fixtures/phase86-evidence.mjs';

const sha='a'.repeat(40),repo='gunesis-game/pmcp';
const note=[
  'PMCP CI evidence v1','commit: '+sha,'ref: refs/heads/main','event: push','workflow: PMCP CI',
  'run: https://github.com/gunesis-game/pmcp/actions/runs/123 (attempt 1)',
  'recorded_utc: 2026-12-05T09:16:23.592Z','toolchain: node v26.13.1, pnpm 12.24.0',
  'tests: tests 321, pass 321, fail 0, cancelled 0, skipped 0, todo 0',
  'audit (high): No known vulnerabilities found',
  'passed steps: Windows synthetic OAuth checks, frozen install, dependency audit, Wrangler start, Turso SDK transport audit, tests, local Worker smoke, local authenticated Worker acceptance, production dry run, dependency files unchanged'
].join('\n');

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
    note.split('\n').slice(0,7).join('\n'),note.replace('PMCP CI evidence v1','PMCP Phase 86 dry evidence v1')]){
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
