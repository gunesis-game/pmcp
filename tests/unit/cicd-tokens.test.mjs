import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../../scripts/cicd/cloudflare-api.mjs';
import {expiry, policies, sweepable, tokenName} from '../../scripts/cicd/tokens.mjs';

const config = loadConfig();

test('token names carry the run, attempt and profile', () => {
  assert.equal(tokenName('pmcp-run-', 123, 2, 'cloudflare-config'), 'pmcp-run-123-2-cloudflare-config');
  assert.throws(() => tokenName('pmcp-run-', 'x', 1, 'a'));
  assert.throws(() => tokenName('pmcp-run-', 1, 1, 'Bad Profile'));
});

test('expiry is the job time plus the margin, in whole seconds', () => {
  assert.equal(expiry(new Date('2026-12-06T12:00:00.500Z'), 15, 10), '2026-12-06T12:25:00Z');
  assert.throws(() => expiry(new Date(), 0, 10));
  assert.throws(() => expiry(new Date(), 361, 10));
});

test('profiles resolve to permission groups of the right scope', () => {
  const groups = [
    {id: 'a1', name: 'Access: Apps and Policies Write', scopes: ['com.cloudflare.api.account']},
    {id: 'a2', name: 'Access: Organizations, Identity Providers, and Groups Write', scopes: ['com.cloudflare.api.account']},
    {id: 'a3', name: 'Access: Users Read', scopes: ['com.cloudflare.api.account']},
    {id: 'a4', name: 'MCP Portals Write', scopes: ['com.cloudflare.api.account']},
    {id: 'z1', name: 'Bot Management Write', scopes: ['com.cloudflare.api.account.zone']},
    {id: 'z2', name: 'Zone Read', scopes: ['com.cloudflare.api.account.zone']},
  ];
  const result = policies(config.tokens.profiles['cloudflare-config'], groups, config.account_id, config.zone.id);
  assert.deepEqual(result[0].resources, {[`com.cloudflare.api.account.${config.account_id}`]: '*'});
  assert.deepEqual(result[0].permission_groups, [{id: 'a1'}, {id: 'a2'}, {id: 'a3'}, {id: 'a4'}]);
  assert.deepEqual(result[1].resources, {[`com.cloudflare.api.account.zone.${config.zone.id}`]: '*'});
  assert.deepEqual(result[1].permission_groups, [{id: 'z1'}, {id: 'z2'}]);
  assert.throws(() => policies({zone: ['Access: Users Read']}, groups, 'a', 'z'), /not found/);
});

test('a sweep takes expired tokens and tokens of finished runs only', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const tokens = [
    {name: 'pmcp-cicd-master'},
    {name: 'pmcp-run-1-1-cloudflare-config', expires_on: '2026-12-06T13:00:00Z'},
    {name: 'pmcp-run-2-1-cloudflare-config', expires_on: '2026-12-06T13:00:00Z'},
    {name: 'pmcp-run-3-1-cloudflare-config', expires_on: '2026-12-06T11:00:00Z'},
  ];
  const doomed = sweepable(tokens, 'pmcp-run-', now, id => id === '1' || id === '3');
  assert.deepEqual(doomed.map(t => t.name), ['pmcp-run-2-1-cloudflare-config', 'pmcp-run-3-1-cloudflare-config']);
});
