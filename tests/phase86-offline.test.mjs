import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../scripts/phase86-offline.mjs',import.meta.url));
test('offline entry point emits only synthetic evidence',()=>{
  const r=spawnSync(process.execPath,[script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0);
  const e=JSON.parse(r.stdout);
  assert.equal(e.mode,'synthetic-only');
  assert.equal(e.authorization,'not-used');
  assert.equal(e.criteria.S4,'pending');
  assert.equal(e.outcome,'simulated-pass');
});
test('offline entry point refuses live mode and does not echo input',()=>{
  const r=spawnSync(process.execPath,[script,'--live','synthetic-private-marker'],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,2);
  assert.equal(r.stdout,'');
  assert.ok(!r.stderr.includes('synthetic-private-marker'));
});
