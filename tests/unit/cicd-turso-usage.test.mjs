import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {FREE_LIMITS, THRESHOLD, databaseNames, sumUsage, usageVerdict} from '../../scripts/cicd/turso-usage.mjs';

test('the usage check reads both stage databases of the organization', () => {
  const config = loadConfig();
  assert.deepEqual(databaseNames(config).sort(), ['pmcp', 'pmcp-rc']);
  const other = structuredClone(config);
  other.stages.rc.database = 'turso://pmcp-rc-someoneelse.aws-eu-west-1.turso.io';
  assert.throws(() => databaseNames(other), /not in the/);
  other.stages.rc.database = config.stages.production.database;
  assert.throws(() => databaseNames(other), /differ/);
});

test('usage is the sum over databases, from total or usage', () => {
  const {totals, databases} = sumUsage([
    {total: {rows_read: 10, rows_written: 2, storage_bytes: 100}},
    {database: {uuid: 'b', usage: {rows_read: 5, rows_written: 1, storage_bytes: 50}}},
    {database: {total: {}}},
  ]);
  assert.equal(databases, 3);
  assert.deepEqual(totals, {rows_read: 15, rows_written: 3, storage_bytes: 150});
  assert.throws(() => sumUsage([]), /no database usage/);
  assert.throws(() => sumUsage([{database: {}}]), /no total/);
  assert.throws(() => sumUsage([{total: {rows_read: '7'}}]), /not a count/);
});

test('limits are the Free plan\'s', () => {
  assert.deepEqual(FREE_LIMITS, {rows_read: 500e6, rows_written: 10e6, storage_bytes: 5e9});
});

test('the check stops at 80% of any limit', () => {
  assert.equal(THRESHOLD, 0.8);
  const quotas = FREE_LIMITS;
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
