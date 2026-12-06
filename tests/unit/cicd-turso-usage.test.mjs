import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {ORGANIZATION, THRESHOLD, organization, planQuotas, sumUsage, usageVerdict} from '../../scripts/cicd/turso-usage.mjs';

const plans = {plans: [
  {name: 'starter', quotas: {rowsRead: 500e6, rowsWritten: 10e6, storage: 5e9}},
  {name: 'scaler', quotas: {rowsRead: 100e9, rowsWritten: 100e6, storage: 24e9}},
]};

test('the usage check reads the organization of both stage databases', () => {
  const config = loadConfig();
  assert.equal(organization(config), ORGANIZATION);
  const other = structuredClone(config);
  other.stages.rc.database = 'turso://pmcp-rc-someoneelse.aws-eu-west-1.turso.io';
  assert.throws(() => organization(other), /not in the/);
});

test('usage is the sum over databases, from total or usage', () => {
  const {totals, databases} = sumUsage({organization: {databases: [
    {uuid: 'a', total: {rows_read: 10, rows_written: 2, storage_bytes: 100}},
    {uuid: 'b', usage: {rows_read: 5, rows_written: 1, storage_bytes: 50}},
    {uuid: 'c', total: {}},
  ]}});
  assert.equal(databases, 3);
  assert.deepEqual(totals, {rows_read: 15, rows_written: 3, storage_bytes: 150});
  assert.throws(() => sumUsage({organization: {}}), /databases/);
  assert.throws(() => sumUsage({organization: {databases: [{total: {rows_read: '7'}}]}}), /not a count/);
});

test('quotas come from the subscribed plan and must all be present', () => {
  assert.deepEqual(planQuotas(plans, 'starter'), {rows_read: 500e6, rows_written: 10e6, storage_bytes: 5e9});
  assert.throws(() => planQuotas(plans, 'enterprise'), /not found/);
  assert.throws(() => planQuotas({plans: [{name: 'starter', quotas: {rowsRead: 1, rowsWritten: 1}}]}, 'starter'), /storage/);
});

test('the check stops at 80% of any limit', () => {
  assert.equal(THRESHOLD, 0.8);
  const quotas = planQuotas(plans, 'starter');
  assert.equal(usageVerdict({rows_read: 399e6, rows_written: 7.99e6, storage_bytes: 3.9e9}, quotas).ok, true);
  for (const totals of [
    {rows_read: 400e6, rows_written: 0, storage_bytes: 0},
    {rows_read: 0, rows_written: 8e6, storage_bytes: 0},
    {rows_read: 0, rows_written: 0, storage_bytes: 4e9},
  ]) {
    const verdict = usageVerdict(totals, quotas);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.lines.filter(l => l.over).length, 1);
  }
});
