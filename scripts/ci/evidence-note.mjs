import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// The one home for the CI evidence note format: the CI workflow writes it with
// composeCiNote and the end-to-end workflows check it with qualifiedCiNote, so
// the writer and the checker cannot drift apart.
export const ciWorkflow='CI';
const header='PMCP CI evidence v2';
const stages='passed stages: build, unit tests, Linux integration tests, Windows integration tests';
const toolchain='toolchain: node v26.13.1, pnpm 12.24.0';
const keys=['tests','pass','fail','cancelled','skipped','todo'];

/** Reads the node --test summary and requires a complete, fully passing run. */
export function testCounts(tap){
  const counts={};
  for(const match of tap.matchAll(/^(?:#|ℹ) (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gmu))counts[match[1]]=Number(match[2]);
  for(const key of keys)if(!Number.isSafeInteger(counts[key]))throw Error('Missing test summary: '+key);
  if(counts.tests<1||counts.fail||counts.cancelled||counts.skipped||counts.todo||counts.pass!==counts.tests)
    throw Error('Unexpected test summary.');
  return counts;
}

export function composeCiNote({env,counts,audit,pnpm,recorded=new Date().toISOString()}){
  for(const key of ['GITHUB_SHA','GITHUB_REF','GITHUB_EVENT_NAME','GITHUB_WORKFLOW','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','GITHUB_SERVER_URL','GITHUB_REPOSITORY'])
    if(!env[key])throw Error('Missing '+key+'.');
  if(env.GITHUB_WORKFLOW!==ciWorkflow)throw Error('Unexpected workflow.');
  const total=Object.fromEntries(keys.map(key=>[key,counts.reduce((sum,c)=>sum+c[key],0)]));
  const auditLine=audit.split('\n').map(line=>line.trim()).filter(Boolean).at(-1)?.slice(0,200)??'';
  if(!auditLine)throw Error('Missing audit output.');
  return [header,'commit: '+env.GITHUB_SHA,'ref: '+env.GITHUB_REF,'event: '+env.GITHUB_EVENT_NAME,
    'workflow: '+env.GITHUB_WORKFLOW,
    'run: '+env.GITHUB_SERVER_URL+'/'+env.GITHUB_REPOSITORY+'/actions/runs/'+env.GITHUB_RUN_ID+' (attempt '+env.GITHUB_RUN_ATTEMPT+')',
    'recorded_utc: '+recorded,'toolchain: node '+process.version+', pnpm '+pnpm,
    'tests: '+keys.map(key=>key+' '+total[key]).join(', '),'audit (high): '+auditLine,stages].join('\n')+'\n';
}

// Only a complete CI evidence record qualifies. Never merge fields across
// appended records, and never log the input note on rejection.
export function qualifiedCiNote(note,sha,repo) {
  if (!/^[a-f0-9]{40}$/.test(sha) || repo !== 'gunesis-game/pmcp' ||
      typeof note !== 'string' || note.length > 262144) return false;
  const blocks=note.replaceAll('\r\n','\n').split(new RegExp('^'+header+'$','m')).slice(1);
  for(const block of blocks){
    const lines=block.trim().split('\n').slice(0,10);
    if(lines.length!==10) continue;
    const [commit,ref,event,workflow,run,time,tools,tests,audit,passed]=lines;
    if(commit!=='commit: '+sha || ref!=='ref: refs/heads/main' ||
       !['event: push','event: workflow_dispatch'].includes(event) ||
       workflow!=='workflow: '+ciWorkflow ||
       !/^run: https:\/\/github\.com\/gunesis-game\/pmcp\/actions\/runs\/[1-9]\d* \(attempt [1-9]\d*\)$/.test(run) ||
       !/^recorded_utc: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) ||
       !Number.isFinite(Date.parse(time.slice(14))) ||
       tools!==toolchain || audit!=='audit (high): No known vulnerabilities found' || passed!==stages) continue;
    const counts=tests.match(/^tests: tests ([1-9]\d*), pass ([1-9]\d*), fail 0, cancelled 0, skipped 0, todo 0$/);
    if(counts && counts[1]===counts[2] && Number.isSafeInteger(Number(counts[1]))) return true;
  }
  return false;
}

// CLI: counts <tap-file> | compose (UNIT_COUNTS, INTEGRATION_COUNTS, AUDIT, PNPM_VERSION) | check <sha> <repo> (note on stdin)
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [command,...args]=process.argv.slice(2);
  try{
    if(command==='counts'&&args.length===1){
      console.log(JSON.stringify(testCounts(readFileSync(args[0],'utf8'))));
    }else if(command==='compose'&&args.length===0){
      const counts=[process.env.UNIT_COUNTS,process.env.INTEGRATION_COUNTS].map(value=>testCounts(
        keys.map(key=>'ℹ '+key+' '+JSON.parse(value??'{}')[key]).join('\n')));
      process.stdout.write(composeCiNote({env:process.env,counts,audit:process.env.AUDIT??'',pnpm:process.env.PNPM_VERSION??''}));
    }else if(command==='check'&&args.length===2){
      if(!qualifiedCiNote(readFileSync(0,'utf8'),args[0],args[1]))throw Error();
      console.log('ci-evidence-qualified');
    }else throw Error('Usage: counts <tap> | compose | check <sha> <repo>');
  }catch(error){
    console.error(command==='check'?'ci-evidence-rejected':error.message);
    process.exitCode=1;
  }
}
