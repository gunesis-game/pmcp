import {pathToFileURL} from 'node:url';

// This writer deliberately takes only a fixed, validated execution status.
// No provider payload, fingerprint, credential, or arbitrary log is accepted.
export function dryNote({sha,repo,run,attempt,status,ref,event}){
  if(typeof sha!=='string' || !/^[a-f0-9]{40}$/.test(sha) ||
     repo!=='gunesis-game/pmcp' || typeof run!=='string' || !/^[1-9]\d{0,19}$/.test(run) ||
     typeof attempt!=='string' || !/^[1-9]\d{0,5}$/.test(attempt) ||
     status!=='phase86-dry-pass' || ref!=='refs/heads/main' || event!=='workflow_dispatch')
    throw Error('phase86-dry-note-rejected');
  return ['PMCP Phase 86 dry evidence v1','commit: '+sha,'ref: refs/heads/main',
    'event: workflow_dispatch','workflow: PMCP Phase 86 manual acceptance',
    'run: https://github.com/'+repo+'/actions/runs/'+run+' (attempt '+attempt+')',
    'mode: synthetic-only','authorization: not-used','outcome: simulated-pass',
    'provider-contact: none','cleanup: synthetic revocation and destruction passed',
    'live-acceptance: pending','S1: suspended','S2: replaced','S3: replaced-unverified',
    'S4: pending','S5: pending','S6: pending'].join('\n')+'\n';
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==2)throw Error();
    const e=process.env;
    process.stdout.write(dryNote({sha:e.GITHUB_SHA,repo:e.GITHUB_REPOSITORY,run:e.GITHUB_RUN_ID,
      attempt:e.GITHUB_RUN_ATTEMPT,status:e.DRY_STATUS,ref:e.GITHUB_REF,event:e.GITHUB_EVENT_NAME}));
  }catch{console.error('phase86-dry-note-rejected');process.exitCode=1;}
}
