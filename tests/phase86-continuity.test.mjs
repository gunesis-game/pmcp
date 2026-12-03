import {test} from 'node:test';
import assert from 'node:assert/strict';
import {continuity} from './fixtures/phase86-continuity.mjs';

// Synthetic credential continuity fixture. Never use real OAuth credentials here.
const a=()=>Buffer.from('synthetic-access');
const r=()=>Buffer.from('synthetic-refresh');
test('original access continuity rejects substitution',()=>{
  const c=continuity(a(),r());
  try {assert.equal(c.check('access',a()),true);assert.equal(c.check('access',r()),false);}
  finally {c.dispose();}
});
test('original refresh is consumed at most once',()=>{
  const c=continuity(a(),r());
  try {assert.equal(c.consumeRefresh(a()),false);assert.equal(c.consumeRefresh(r()),true);assert.equal(c.consumeRefresh(r()),false);}
  finally {c.dispose();}
});
test('fingerprints are domain separated and per-run',()=>{
  const x=continuity(a(),a()),y=continuity(a(),a());
  try {assert.notEqual(x.evidence().access,x.evidence().refresh);assert.notEqual(x.evidence().access,y.evidence().access);assert.match(x.evidence().access,/^[0-9a-f]{32}$/);}
  finally {x.dispose();y.dispose();}
});
test('disposal disables continuity and evidence',()=>{
  const c=continuity(a(),r());c.dispose();c.dispose();
  assert.equal(c.check('access',a()),false);assert.equal(c.consumeRefresh(r()),false);assert.throws(()=>c.evidence(),/disposed/);
});
