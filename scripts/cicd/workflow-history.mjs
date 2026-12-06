import {pathToFileURL} from 'node:url';

// Workflow history cleanup for one workflow: the workflow whose run called it.
// Keeps that workflow's four newest completed runs that succeeded or failed and
// deletes its other completed runs; the cleanup's own earlier standalone runs
// (workflow_run and dispatch) are deleted too. Other workflows are never touched.
//
//   node scripts/cicd/workflow-history.mjs
//
// Environment: GH_TOKEN, GH_REPO, CURRENT_RUN_ID, WORKFLOW_REF (github.workflow_ref),
// EVENT_NAME, TRIGGER_WORKFLOW_PATH (github.event.workflow_run.path) and
// DISPATCH_WORKFLOW (the dispatch input).

export const keep = 4;
export const self = '.github/workflows/maintenance-workflow-history.yml';
const workflowPath = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/;

// The workflow file the cleanup is for. Called as a reusable workflow, github.workflow_ref
// names the caller; run on its own, the trigger names it.
export function scope({workflowRef, eventName, triggerPath, dispatchWorkflow}) {
  const match = /^[^/]+\/[^/]+\/(\.github\/workflows\/[^@]+)@/.exec(workflowRef ?? '');
  if (!match) throw Error('github.workflow_ref is not a workflow file reference');
  let path = match[1];
  if (path === self) {
    if (eventName === 'workflow_run') path = triggerPath;
    else if (eventName === 'workflow_dispatch') path = dispatchWorkflow?.includes('/') ? dispatchWorkflow : `.github/workflows/${dispatchWorkflow}`;
    else throw Error(`the cleanup cannot run on its own for ${eventName}`);
  }
  if (!workflowPath.test(path ?? '') || path === self) throw Error(`no workflow to clean up: ${path}`);
  return path;
}

// Runs to delete from one workflow's runs: completed ones outside the newest `count`
// that succeeded or failed, never the running cleanup's own run.
export function deletions(runs, {path, current, count = keep}) {
  const completed = runs.filter(run => run.path === path && run.status === 'completed');
  const kept = new Set(completed
    .filter(run => run.conclusion === 'success' || run.conclusion === 'failure')
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    .slice(0, count).map(run => run.id));
  return completed.filter(run => !kept.has(run.id) && String(run.id) !== String(current))
    .map(run => ({id: run.id, attempt: run.run_attempt}));
}

function github(token, repo) {
  const request = async (method, path) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {method, headers: {
      authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28'}});
    if (!response.ok) throw Error(`${method} ${path}: ${response.status}`);
    return response.status === 204 ? undefined : response.json();
  };
  return {
    request,
    async runs(path) {
      const file = path.split('/').pop(), runs = [];
      for (let page = 1; ; page++) {
        const body = await request('GET', `actions/workflows/${file}/runs?per_page=100&page=${page}`);
        runs.push(...body.workflow_runs);
        if (body.workflow_runs.length < 100) return runs;
      }
    },
  };
}

async function main(env = process.env) {
  const path = scope({workflowRef: env.WORKFLOW_REF, eventName: env.EVENT_NAME,
    triggerPath: env.TRIGGER_WORKFLOW_PATH, dispatchWorkflow: env.DISPATCH_WORKFLOW});
  const api = github(env.GH_TOKEN, env.GH_REPO);
  const current = env.CURRENT_RUN_ID;
  console.log(`Cleaning up ${path}: keeping its ${keep} newest successful or failed runs`);
  const plan = [...deletions(await api.runs(path), {path, current}),
    ...deletions(await api.runs(self), {path: self, current, count: 0})];
  for (const {id, attempt} of plan) {
    // Recheck that the run has not been restarted since it was listed.
    const run = await api.request('GET', `actions/runs/${id}`);
    if (run.status !== 'completed' || run.run_attempt !== attempt) { console.log(`Preserving changed or active run ${id}`); continue; }
    await api.request('DELETE', `actions/runs/${id}`);
    console.log(`Deleted completed run ${id} of ${run.path}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
