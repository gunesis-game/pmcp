import {setTimeout as delay} from 'node:timers/promises';

// GitHub-only request channel between the Windows controller and the Linux
// recovery job of one e2e-oauth2 run (formerly Phase 86; record:
// phase-86-per-identity-revocation-2026-12-05.md, controller revocation request
// channel). The controller holds no Cloudflare credential: it posts a pending
// commit status as the request and reads the recovery job's dedicated step
// outcome as the answer. Statuses carry no secrets.
export const repository = 'gunesis-game/pmcp';
export const modes = ['normal', 's2-drill'];
export const requests = {
  'preflight-signin':{step:'Serve the preflight before sign-in'},
  'preflight-exchange':{step:'Serve the preflight before the code exchange'},
  issued:{step:'Observe issued session'},
  revoke:{step:'Revoke workflow identity'},
};
export const controllerJob = mode => `OAuth2 controller (${mode})`;
export const recoveryJob = mode => `OAuth2 recovery (${mode})`;
export const context = (mode, kind) => `e2e-oauth2/${mode}/${kind}`;
export const runUrl = (runId, attempt) => `https://github.com/${repository}/actions/runs/${runId}/attempts/${attempt}`;

const api = 'https://api.github.com/repos/' + repository;
const sha = /^[a-f0-9]{40}$/;
const number = /^[1-9]\d{0,19}$/;

// The run's identity from the GitHub Actions environment; throws when incomplete.
export function runOf(env, mode) {
  if (env?.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== repository || !modes.includes(mode) ||
      !number.test(env.GITHUB_RUN_ID ?? '') || !number.test(env.GITHUB_RUN_ATTEMPT ?? '') ||
      !sha.test(env.PMCP_E2E_COMMIT ?? '') || typeof env.GH_TOKEN !== 'string' || env.GH_TOKEN.length === 0) {
    throw Error('e2e-oauth2-run-rejected');
  }
  return {mode, runId:env.GITHUB_RUN_ID, attempt:env.GITHUB_RUN_ATTEMPT, commit:env.PMCP_E2E_COMMIT, token:env.GH_TOKEN};
}

const headers = run => ({Authorization:'Bearer ' + run.token, Accept:'application/vnd.github+json'});

// A job of this run by its own name. In a called workflow GitHub prefixes the
// callers' names ("Release candidate / E2E OAuth2 · normal / OAuth2 controller (normal)").
export function jobNamed(jobs, name) {
  const matches = (Array.isArray(jobs) ? jobs : []).filter(job => job?.name === name ||
    (typeof job?.name === 'string' && job.name.endsWith(' / ' + name)));
  if (matches.length > 1) throw Error('duplicate-job');
  return matches[0];
}

export async function runJobs(run, signal) {
  const response = await fetch(`${api}/actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`, {
    signal:AbortSignal.any([signal, AbortSignal.timeout(5000)]), redirect:'error', credentials:'omit', headers:headers(run)});
  if (!response.ok) throw Error('jobs-unavailable');
  const result = await response.json();
  if (!Array.isArray(result.jobs) || result.total_count !== result.jobs.length) throw Error('jobs-incomplete');
  return result.jobs;
}

export async function commitStatuses(run, signal) {
  const response = await fetch(`${api}/commits/${run.commit}/statuses?per_page=100`, {
    signal:AbortSignal.any([signal, AbortSignal.timeout(5000)]), redirect:'error', credentials:'omit', headers:headers(run)});
  if (!response.ok) throw Error('statuses-unavailable');
  return response.json();
}

// True only for a request this run attempt's controller posted: exact context,
// this attempt's URL and the GitHub Actions bot as creator.
export function requested(statuses, run, kind) {
  return Array.isArray(statuses) && Object.hasOwn(requests, kind) && statuses.some(status =>
    status?.context === context(run.mode, kind) && status.state === 'pending' &&
    status.target_url === runUrl(run.runId, run.attempt) &&
    status.creator?.login === 'github-actions[bot]' && status.creator?.type === 'Bot');
}

// The controller's side: one request per kind; the answer is the recovery
// step's outcome ('success' acknowledges, anything else refuses).
export class RequestChannel {
  #run;
  #request;
  #pause;
  #pending = new Map();

  constructor(run, {request = fetch, pause = (ms, signal) => delay(ms, undefined, {signal})} = {}) {
    if (!run || !modes.includes(run.mode) || typeof request !== 'function' || typeof pause !== 'function') {
      throw Error('e2e-oauth2-channel-rejected');
    }
    this.#run = run;
    this.#request = request;
    this.#pause = pause;
  }

  async #post(kind, signal) {
    const response = await this.#request(`${api}/statuses/${this.#run.commit}`, {
      method:'POST', redirect:'error', credentials:'omit', signal,
      headers:{...headers(this.#run), 'Content-Type':'application/json'},
      body:JSON.stringify({state:'pending', context:context(this.#run.mode, kind),
        description:'e2e-oauth2 controller request', target_url:runUrl(this.#run.runId, this.#run.attempt)}),
    });
    void response.body?.cancel().catch(() => {});
    if (response.status !== 201) throw Error('request-rejected');
  }

  async #outcome(kind, signal) {
    const response = await this.#request(`${api}/actions/runs/${this.#run.runId}/attempts/${this.#run.attempt}/jobs?per_page=100`,
      {method:'GET', redirect:'error', credentials:'omit', signal, headers:headers(this.#run)});
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return 'waiting';
    }
    let job;
    try { job = jobNamed((await response.json())?.jobs, recoveryJob(this.#run.mode)); } catch { return 'refused'; }
    if (!job) return 'waiting';
    const matched = job.steps?.filter?.(step => step?.name === requests[kind].step) ?? [];
    if (matched.length > 1) return 'refused';
    if (matched[0]?.status === 'completed') return matched[0].conclusion === 'success' ? 'acknowledged' : 'refused';
    return job.status === 'completed' ? 'refused' : 'waiting';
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

  // Repeated calls share the first outcome, so the controller's cleanup revoke
  // reuses an acknowledged S3 revocation.
  request(kind, ms) {
    if (!Object.hasOwn(requests, kind) || !Number.isInteger(ms) || ms < 1000 || ms > 300000) {
      return Promise.resolve(false);
    }
    if (!this.#pending.has(kind)) this.#pending.set(kind, this.#exchange(kind, ms));
    return this.#pending.get(kind);
  }
}
