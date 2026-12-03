import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

// Synthetic credential continuity fixture. Never use real OAuth credentials here.
function continuity(access, refresh) {
  const key=randomBytes(32);
  let disposed=false;
  const digest=(kind,value)=>createHmac('sha256',key).update(kind).update('\0').update(value).digest();
  const originals={access:digest('access',access),refresh:digest('refresh',refresh)};
  let refreshUsed=false;
  return {
    check(kind,value) {
      if(disposed || !Object.hasOwn(originals,kind) || !Buffer.isBuffer(value)) return false;
      const candidate=digest(kind,value);
      try {return timingSafeEqual(originals[kind],candidate);} finally {candidate.fill(0);}
    },
    consumeRefresh(value) {
      if(refreshUsed || !this.check('refresh',value)) return false;
      refreshUsed=true;return true;
    },
    evidence() {
      if(disposed) throw Error('disposed');
      return Object.fromEntries(Object.entries(originals).map(([kind,value])=>[kind,value.subarray(0,16).toString('hex')]));
    },
    dispose() {
      key.fill(0);for(const value of Object.values(originals)) value.fill(0);
      disposed=true;
    }
  };
}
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
