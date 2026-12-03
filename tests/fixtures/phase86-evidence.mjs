// Synthetic evidence projection only; never represents live qualification.
export function reducedEvidence(result) {
  const e=result.evidence;
  const fingerprint=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value)?value:null;
  const probes=[5,15,30,60,90,120].map(offset=>{
    const p=e.probes.find(p=>p.offset===offset);
    return {offset,result:p?.result==='access-rejected'?'access-rejected':p?.result==='worker-admitted'?'worker-admitted':p?'unexpected':'not-observed'};
  });
  return {
    mode:'synthetic-only',authorization:'not-used',
    preflight:result.preflight===true,
    fingerprints:{access:fingerprint(e.fingerprints?.access),refresh:fingerprint(e.fingerprints?.refresh)},
    probes,cleanup:{revocation:e.cleanup===true,destruction:e.destroyed===true},
    assessmentRequired:e.assessmentRequired===true,
    outcome:e.outcome==='simulated-pass'?'simulated-pass':'failed',
    liveEvidence:{client:null,utcTiming:null,clockOffset:null,responseProvenance:null,configurationDigests:null,disclosureReview:'pending'},
    criteria:{S1:'suspended',S2:'replaced',S3:'replaced-unverified',S4:'pending',S5:'pending',S6:'pending'}
  };
}
