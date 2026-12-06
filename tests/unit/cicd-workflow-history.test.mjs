import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deletions, scope, self} from '../../scripts/cicd/workflow-history.mjs';

const ci = '.github/workflows/ci.yml';
const ref = path => `gunesis-game/pmcp/${path}@refs/heads/main`;

test('the scope is the calling workflow, or the trigger when the cleanup runs on its own', () => {
  assert.equal(scope({workflowRef: ref(ci), eventName: 'push'}), ci);
  assert.equal(scope({workflowRef: ref('.github/workflows/promote.yml'), eventName: 'workflow_dispatch', dispatchWorkflow: 'ci.yml'}), '.github/workflows/promote.yml');
  assert.equal(scope({workflowRef: ref(self), eventName: 'workflow_run', triggerPath: '.github/workflows/rollback.yml'}), '.github/workflows/rollback.yml');
  assert.equal(scope({workflowRef: ref(self), eventName: 'workflow_dispatch', dispatchWorkflow: 'ci.yml'}), ci);
  assert.throws(() => scope({workflowRef: ref(self), eventName: 'workflow_dispatch', dispatchWorkflow: ''}), /no workflow/);
  assert.throws(() => scope({workflowRef: ref(self), eventName: 'workflow_dispatch', dispatchWorkflow: 'maintenance-workflow-history.yml'}), /no workflow/);
  assert.throws(() => scope({workflowRef: ref(self), eventName: 'schedule'}), /on its own/);
  assert.throws(() => scope({workflowRef: undefined}), /workflow_ref/);
});

test('only the scoped workflow is cleaned: four newest successful or failed runs stay', () => {
  const run = (id, conclusion, path = ci, status = 'completed') =>
    ({id, path, status, conclusion, run_attempt: 1, created_at: `2026-12-06T00:00:${String(id).padStart(2, '0')}Z`});
  const runs = [run(1, 'success'), run(2, 'failure'), run(3, 'cancelled'), run(4, 'success'), run(5, 'success'),
    run(6, 'skipped'), run(7, 'failure'), run(8, null, ci, 'in_progress'), run(9, 'success', '.github/workflows/promote.yml')];
  assert.deepEqual(deletions(runs, {path: ci, current: 99}).map(r => r.id), [1, 3, 6]);
  assert.deepEqual(deletions(runs, {path: ci, current: 3}).map(r => r.id), [1, 6]);
  assert.deepEqual(deletions(runs, {path: ci, current: 99, count: 0}).map(r => r.id), [1, 2, 3, 4, 5, 6, 7]);
});
