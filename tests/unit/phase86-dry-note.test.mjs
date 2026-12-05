import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dryNote} from '../../scripts/phase86-dry-note.mjs';
const valid={sha:'a'.repeat(40),repo:'gunesis-game/pmcp',run:'123',attempt:'1',
  status:'phase86-dry-pass',ref:'refs/heads/main',event:'workflow_dispatch'};
test('Phase 86 durable dry note distinguishes simulation from live acceptance',()=>{
  const note=dryNote(valid);
  assert.match(note,/^PMCP Phase 86 dry evidence v1\n/);
  assert.match(note,/\nmode: synthetic-only\n/);
  assert.match(note,/\nlive-acceptance: pending\n/);
  assert.match(note,/\nS6: pending\n/);
  assert.equal(note.includes('fingerprint'),false);
});
test('Phase 86 durable dry note rejects untrusted execution metadata',()=>{
  for(const patch of [{sha:'bad'},{repo:'other/repo'},{run:'123\nsecret'},{attempt:'0'},
    {status:'phase86-dry-pass\nsecret'},{status:'failed'},{ref:'refs/heads/other'},{event:'push'}]){
    assert.throws(()=>dryNote({...valid,...patch}),/^Error: phase86-dry-note-rejected$/);
  }
});
