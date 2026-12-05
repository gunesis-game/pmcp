import {setTimeout as delay} from 'node:timers/promises';

// GitHub-only request channel between the Windows controller and the
// independent recovery runner (record: phase-86-per-identity-revocation-2026-12-05.md,
// controller revocation request channel). The controller never holds the
// recovery credential: it posts a commit status as the request and reads the
// recovery job's dedicated step outcome as the acknowledgement.
export const repository = 'gunesis-game/pmcp';
export const recoveryJob = 'Phase 86 independent recovery';
export const requests = {
  issued:{context:'phase86/issued-session', step:'Observe issued session'},
  revoke:{context:'phase86/revoke-workflow-identity', step:'Revoke workflow identity'},
};
export const runUrl = runId => 'https://github.com/' + repository + '/actions/runs/' + runId;

const api = 'https://api.github.com/repos/' + repository;
const sha = /^[a-f0-9]{40}$/;
const runId = /^[1-9]\d{0,19}$/;

// True only for a request this run's controller posted: exact context, this
// run's URL and the GitHub Actions bot as creator. Statuses carry no secrets.
export function requested(statuses, kind, id) {
  const {context} = requests[kind] ?? {};
  return Array.isArray(statuses) && typeof context === 'string' && statuses.some(status =>
    status?.context === context && status.state === 'pending' && status.target_url === runUrl(id) &&
    status.creator?.login === 'github-actions[bot]' && status.creator?.type === 'Bot');
}

export class Phase86RevocationChannel {
  #env;
  #request;
  #pause;
  #pending = new Map();

  constructor({env, request = fetch, pause = ms => delay(ms)} = {}) {
    if (env?.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
        env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
        env.GITHUB_JOB !== 'live' || env.RUNNER_OS !== 'Windows' || env.GITHUB_RUN_ATTEMPT !== '1' ||
        !runId.test(env.GITHUB_RUN_ID ?? '') || !sha.test(env.GITHUB_SHA ?? '') ||
        typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0 ||
        Object.hasOwn(env, 'PMCP_PHASE86_RECOVERY_TOKEN') ||
        typeof request !== 'function' || typeof pause !== 'function') {
      throw Error('phase86-channel-configuration-rejected');
    }
    this.#env = {runId:env.GITHUB_RUN_ID, sha:env.GITHUB_SHA, token:env.GH_TOKEN};
    this.#request = request;
    this.#pause = pause;
  }

  #headers() {
    return {Authorization:'Bearer ' + this.#env.token, Accept:'application/vnd.github+json'};
  }

  async #post(kind, signal) {
    const response = await this.#request(api + '/statuses/' + this.#env.sha, {
      method:'POST', redirect:'error', credentials:'omit', signal,
      headers:{...this.#headers(), 'Content-Type':'application/json'},
      body:JSON.stringify({state:'pending', context:requests[kind].context,
        description:'Phase 86 controller request', target_url:runUrl(this.#env.runId)}),
    });
    void response.body?.cancel().catch(() => {});
    if (response.status !== 201) throw Error('request-rejected');
  }

  // 'success' acknowledges; any other completed outcome, or a completed
  // recovery job without the step succeeding, is a refusal.
  async #outcome(kind, signal) {
    const response = await this.#request(api + '/actions/runs/' + this.#env.runId +
      '/attempts/1/jobs?per_page=100', {method:'GET', redirect:'error', credentials:'omit',
      signal, headers:this.#headers()});
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return 'waiting';
    }
    const result = await response.json();
    const jobs = result?.jobs?.filter?.(job => job?.name === recoveryJob) ?? [];
    if (jobs.length !== 1) return jobs.length > 1 ? 'refused' : 'waiting';
    const matched = jobs[0].steps?.filter?.(step => step?.name === requests[kind].step) ?? [];
    if (matched.length > 1) return 'refused';
    if (matched[0]?.status === 'completed') return matched[0].conclusion === 'success' ? 'acknowledged' : 'refused';
    return jobs[0].status === 'completed' ? 'refused' : 'waiting';
  }

  async #exchange(kind, ms) {
    const signal = AbortSignal.timeout(ms);
    try {
      await this.#post(kind, signal);
      for (;;) {
        if (signal.aborted) return false;
        const state = await this.#outcome(kind, signal).catch(() => 'waiting');
        if (state !== 'waiting') return state === 'acknowledged';
        await this.#pause(250, signal);
      }
    } catch {
      return false;
    }
  }

  // One request per kind and run; repeated calls share the first outcome, so
  // the controller's cleanup revoke reuses an acknowledged S3 revocation.
  request(kind, ms) {
    if (!Object.hasOwn(requests, kind) || !Number.isInteger(ms) || ms < 1000 || ms > 300000) {
      return Promise.resolve(false);
    }
    if (!this.#pending.has(kind)) this.#pending.set(kind, this.#exchange(kind, ms));
    return this.#pending.get(kind);
  }
}
