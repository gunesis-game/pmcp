import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

// Synthetic credentials only.
export function continuity(access, refresh) {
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
