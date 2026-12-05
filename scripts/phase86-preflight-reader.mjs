import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Phase86CloudflareObservation} from './phase86-cloudflare-observation.mjs';

// The observed half of the live preflight (phase86-live-preflight.mjs):
// GitHub's current main, this checkout, this commit's CI evidence note and the
// Cloudflare state read with the read-only preflight token. Re-read on every
// call; any failure throws and the preflight denies.
const run = promisify(execFile);
const sha = /^[a-f0-9]{40}$/;

const defaults = {
  git:async args => (await run('git', args, {timeout:15000, maxBuffer:64 * 1024, windowsHide:true})).stdout,
  request:fetch,
  utc:() => Date.now(),
};

export function phase86PreflightReader({env, approvedVersion, observation, ...io} = {}) {
  const {git, request, utc} = {...defaults, ...io};
  if (env?.GITHUB_REPOSITORY !== 'gunesis-game/pmcp' || !sha.test(env.GITHUB_SHA ?? '') ||
      typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0 ||
      Object.hasOwn(env, 'PMCP_PHASE86_RECOVERY_TOKEN')) {
    throw Error('phase86-preflight-reader-rejected');
  }
  observation ??= new Phase86CloudflareObservation({approvedVersion, readToken:env.PMCP_PHASE86_PREFLIGHT_TOKEN});
  delete env.PMCP_PHASE86_PREFLIGHT_TOKEN;
  const token = env.GH_TOKEN;

  return async () => {
    const signal = AbortSignal.timeout(30000);
    const [mainRef, checkout, ciNote, cloudflare] = await Promise.all([
      request('https://api.github.com/repos/gunesis-game/pmcp/git/ref/heads/main', {
        method:'GET', redirect:'error', credentials:'omit', signal,
        headers:{Authorization:'Bearer ' + token, Accept:'application/vnd.github+json'},
      }).then(async response => {
        if (!response.ok) throw Error('main');
        // S6 clock offset: runner UTC minus GitHub's Date header (whole seconds).
        const served = Date.parse(response.headers.get('date') ?? '');
        const received = utc();
        return {body:await response.json(),
          clockOffset:Number.isFinite(served) ? Math.round((received - served) / 1000) : null};
      }),
      git(['rev-parse', 'HEAD']),
      git(['notes', '--ref=ci-evidence', 'show', env.GITHUB_SHA]),
      observation.read(signal),
    ]);
    const main = mainRef.body?.object?.sha;
    if (!sha.test(main ?? '') || mainRef.body.ref !== 'refs/heads/main') throw Error('main');
    return {...cloudflare, main, checkout:checkout.trim(), ciNote:ciNote.replace(/\r?\n$/, ''),
      clockOffset:mainRef.clockOffset};
  };
}
