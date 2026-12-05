import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Only a complete ordinary CI evidence record qualifies. Never merge fields
// across appended records, and never log the input note on rejection.
export function qualifiedCiNote(note,sha,repo) {
  if (!/^[a-f0-9]{40}$/.test(sha) || repo !== 'gunesis-game/pmcp' ||
      typeof note !== 'string' || note.length > 262144) return false;
  const blocks=note.replaceAll('\r\n','\n').split(/^PMCP CI evidence v1$/m).slice(1);
  for(const block of blocks){
    const lines=block.trim().split('\n').slice(0,10);
    if(lines.length!==10) continue;
    const [commit,ref,event,workflow,run,time,toolchain,tests,audit,steps]=lines;
    if(commit!=='commit: '+sha || ref!=='ref: refs/heads/main' ||
       !['event: push','event: workflow_dispatch'].includes(event) ||
       workflow!=='workflow: PMCP CI' ||
       !/^run: https:\/\/github\.com\/gunesis-game\/pmcp\/actions\/runs\/[1-9]\d* \(attempt [1-9]\d*\)$/.test(run) ||
       !/^recorded_utc: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) ||
       !Number.isFinite(Date.parse(time.slice(14))) ||
       toolchain!=='toolchain: node v26.13.1, pnpm 12.24.0' ||
       audit!=='audit (high): No known vulnerabilities found' ||
       steps!=='passed steps: Windows synthetic OAuth checks, frozen install, dependency audit, Wrangler start, Turso SDK transport audit, tests, local Worker smoke, local authenticated Worker acceptance, production dry run, dependency files unchanged') continue;
    const counts=tests.match(/^tests: tests ([1-9]\d*), pass ([1-9]\d*), fail 0, cancelled 0, skipped 0, todo 0$/);
    if(counts && counts[1]===counts[2] && Number.isSafeInteger(Number(counts[1]))) return true;
  }
  return false;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [sha,repo,...extra]=process.argv.slice(2);
    if(extra.length || !qualifiedCiNote(readFileSync(0,'utf8'),sha,repo)) throw Error();
    console.log('phase86-ci-note-qualified');
  }catch{
    console.error('phase86-ci-note-rejected');
    process.exitCode=1;
  }
}
