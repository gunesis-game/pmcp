import {pathToFileURL} from 'node:url';

// Workflow history cleanup, a plugin every workflow ends with. It cleans up only
// the workflow whose run called it (github.workflow_ref; inside a reusable
// workflow that is the top-level workflow of the run): it keeps that workflow's
// four newest completed runs that succeeded or failed and deletes its other
// completed runs. Other workflows are never touched; the cleanup also deletes
// any completed run of its own file, which can only be a leftover standalone run.
// Several cleanups may run in one run, so deleting is idempotent.
//
//   node scripts/cicd/workflow-history.mjs
//
// Environment: GH_TOKEN, GH_REPO, CURRENT_RUN_ID, WORKFLOW_REF (github.workflow_ref).

export const keep = 4;
export const self = '.github/workflows/maintenance-workflow-history.yml';

// The workflow file of the run that called the cleanup.
export function scope(workflowRef) {
  const path = /^[^/]+\/[^/]+\/(\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml)@/.exec(workflowRef ?? '')?.[1];
  if (!path) throw Error('github.workflow_ref is not a workflow file reference');
  if (path === self) throw Error('the cleanup runs only when a workflow calls it');
  return path;
}

// Runs to delete from one workflow's runs: completed ones outside the newest `count`
// that succeeded or failed, never the run the cleanup belongs to.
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
  // Returns undefined for 404: another cleanup of the same run may have deleted it.
  const request = async (method, path) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {method, headers: {
      authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28'}});
    if (response.status === 404 && path.startsWith('actions/runs/')) return undefined;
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
  const path = scope(env.WORKFLOW_REF);
  const api = github(env.GH_TOKEN, env.GH_REPO);
  const current = env.CURRENT_RUN_ID;
  console.log(`Cleaning up ${path}: keeping its ${keep} newest successful or failed runs`);
  const plan = [...deletions(await api.runs(path), {path, current}),
    ...deletions(await api.runs(self), {path: self, current, count: 0})];
  for (const {id, attempt} of plan) {
    // Recheck that the run has not been restarted or deleted since it was listed.
    const run = await api.request('GET', `actions/runs/${id}`);
    if (!run) continue;
    if (run.status !== 'completed' || run.run_attempt !== attempt) { console.log(`Preserving changed or active run ${id}`); continue; }
    await api.request('DELETE', `actions/runs/${id}`);
    console.log(`Deleted completed run ${id} of ${run.path}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
