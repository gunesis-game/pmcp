import {simulate} from '../tests/fixtures/phase86-harness.mjs';
import {reducedEvidence} from '../tests/fixtures/phase86-evidence.mjs';

// No live mode, network, credential input or configuration access.
if (process.argv.length !== 2) {
  console.error('Offline simulation accepts no arguments.');
  process.exitCode=2;
} else {
  const result=await simulate({singlePrincipal:true,inactive:true,configVerified:true,clockVerified:true,cleanupReady:true});
  const evidence=reducedEvidence(result);
  console.log(JSON.stringify(evidence,null,2));
  if(evidence.outcome!=='simulated-pass') process.exitCode=1;
}
