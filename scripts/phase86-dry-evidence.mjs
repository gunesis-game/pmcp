// Strict synthetic-only evidence gate. No free-form strings, fingerprints,
// raw tokens or unknown fields are allowed into the durable dry evidence.
function exactKeys(value,keys){
  return value!==null && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',')===keys.slice().sort().join(',');
}
export function dryEvidence(value){
  if(!exactKeys(value,['mode','authorization','preflight','fingerprints','probes','cleanup','assessmentRequired','outcome','liveEvidence','criteria']) ||
     value.mode!=='synthetic-only' || value.authorization!=='not-used' || value.preflight!==true ||
     value.outcome!=='simulated-pass' || value.assessmentRequired!==false ||
     !exactKeys(value.cleanup,['revocation','destruction']) ||
     value.cleanup.revocation!==true || value.cleanup.destruction!==true ||
     !exactKeys(value.fingerprints,['access','refresh']) ||
     !Object.values(value.fingerprints).every(v=>typeof v==='string' && /^[a-f0-9]{32}$/.test(v)) ||
     !exactKeys(value.liveEvidence,['client','utcTiming','clockOffset','responseProvenance','configurationDigests','disclosureReview']) ||
     value.liveEvidence.disclosureReview!=='pending' ||
     ['client','utcTiming','clockOffset','responseProvenance','configurationDigests'].some(k=>value.liveEvidence[k]!==null) ||
     !exactKeys(value.criteria,['S1','S2','S3','S4','S5','S6']) ||
     value.criteria.S1!=='suspended' || value.criteria.S2!=='replaced' ||
     value.criteria.S3!=='replaced-unverified' ||
     ['S4','S5','S6'].some(k=>value.criteria[k]!=='pending') ||
     !Array.isArray(value.probes) || value.probes.length!==6 ||
     !value.probes.every((p,i)=>exactKeys(p,['offset','result']) &&
       p.offset===[5,15,30,60,90,120][i] &&
       p.result===(i<3?'worker-admitted':'access-rejected'))) throw Error('phase86-evidence-rejected');
  // Construct a new record from fixed values only; never serialize input.
  return {mode:'synthetic-only',authorization:'not-used',outcome:'simulated-pass',
    preflight:true,probes:[5,15,30,60,90,120].map((offset,i)=>({offset,result:i<3?'worker-admitted':'access-rejected'})),
    cleanup:{revocation:true,destruction:true},assessmentRequired:false,
    criteria:{S1:'suspended',S2:'replaced',S3:'replaced-unverified',S4:'pending',S5:'pending',S6:'pending'}};
}
