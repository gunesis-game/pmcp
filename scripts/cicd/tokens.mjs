import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {cloudflare, loadConfig, requireToken} from './cloudflare-api.mjs';

// Per-run Cloudflare tokens (#24). Only this script reads the master token.
//   mint <profile> <minutes>  creates a token named pmcp-run-<run>-<attempt>-<profile>
//                             that expires after <minutes> plus the margin, masks it
//                             and exports it to later steps as CLOUDFLARE_API_TOKEN.
//   revoke                    deletes every token of this run (all attempts).
//   sweep                     deletes per-run tokens that expired or whose run is no
//                             longer queued or running.

const runPattern = /^pmcp-run-(\d+)-(\d+)-[a-z0-9-]+$/;

export function tokenName(prefix, runId, attempt, profile) {
  if (!/^\d+$/.test(String(runId)) || !/^\d+$/.test(String(attempt)) || !/^[a-z0-9-]+$/.test(profile)) {
    throw Error('invalid run or profile for token name');
  }
  return `${prefix}${runId}-${attempt}-${profile}`;
}

export function expiry(now, minutes, margin) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 360) throw Error('token minutes must be 1 to 360');
  return new Date(now.getTime() + (minutes + margin) * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function policies(profile, groups, accountId, zoneId) {
  const byName = new Map(groups.map(g => [g.name, g]));
  const pick = (names, scope) => names.map(name => {
    const group = byName.get(name);
    if (!group || !(group.scopes ?? []).includes(scope)) throw Error(`permission group not found: ${name}`);
    return {id: group.id};
  });
  const out = [];
  if (profile.account?.length) out.push({effect: 'allow', resources: {[`com.cloudflare.api.account.${accountId}`]: '*'},
    permission_groups: pick(profile.account, 'com.cloudflare.api.account')});
  if (profile.zone?.length) out.push({effect: 'allow', resources: {[`com.cloudflare.api.account.zone.${zoneId}`]: '*'},
    permission_groups: pick(profile.zone, 'com.cloudflare.api.account.zone')});
  return out;
}

// Tokens a sweep may delete: expired ones, and ones whose run is finished.
export function sweepable(tokens, prefix, now, runActive) {
  return tokens.filter(t => {
    if (!t.name?.startsWith(prefix)) return false;
    const match = runPattern.exec(t.name);
    if (!match) return true;
    if (t.expires_on && Date.parse(t.expires_on) <= now.getTime()) return true;
    return !runActive(match[1]);
  });
}

function runInfo() {
  const runId = process.env.GITHUB_RUN_ID, attempt = process.env.GITHUB_RUN_ATTEMPT;
  if (!runId || !attempt) throw Error('GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT are required');
  return {runId, attempt};
}

async function githubRunActive(runId) {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
  if (!repo || !token) throw Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required for a sweep');
  const response = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}`, {
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json'},
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw Error(`GitHub run ${runId} lookup returned HTTP ${response.status}`);
  const run = await response.json();
  return run.status !== 'completed';
}

async function main([command, profileName, minutes]) {
  const config = loadConfig();
  const {prefix, margin_minutes: margin} = config.tokens;
  const api = cloudflare(requireToken('CLOUDFLARE_MASTER_TOKEN'));
  const base = `/accounts/${config.account_id}/tokens`;
  if (command === 'mint') {
    const profile = config.tokens.profiles[profileName];
    if (!profile) throw Error(`unknown token profile: ${profileName}`);
    const {runId, attempt} = runInfo();
    const groups = await api.list(`${base}/permission_groups`);
    const name = tokenName(prefix, runId, attempt, profileName);
    const now = new Date();
    const created = await api.post(base, {
      name, expires_on: expiry(now, Number(minutes), margin), not_before: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      policies: policies(profile, groups, config.account_id, config.zone.id),
    });
    const value = created?.value;
    if (typeof value !== 'string' || !value) throw Error('Cloudflare returned no token value');
    process.stdout.write(`::add-mask::${value}\n`);
    const env = process.env.GITHUB_ENV;
    if (!env) throw Error('GITHUB_ENV is required to hand the token to later steps');
    appendFileSync(env, `CLOUDFLARE_API_TOKEN=${value}\n`);
    console.log(`Minted ${name}, expires ${created.expires_on}`);
  } else if (command === 'revoke') {
    const {runId} = runInfo();
    const mine = (await api.list(base)).filter(t => t.name?.startsWith(`${prefix}${runId}-`));
    for (const t of mine) { await api.del(`${base}/${t.id}`); console.log(`Deleted ${t.name}`); }
    if (!mine.length) console.log('No tokens of this run remain');
  } else if (command === 'sweep') {
    const tokens = await api.list(base);
    const active = new Map();
    for (const t of tokens) {
      const match = runPattern.exec(t.name ?? '');
      if (match && !active.has(match[1])) active.set(match[1], await githubRunActive(match[1]));
    }
    const doomed = sweepable(tokens, prefix, new Date(), id => active.get(id));
    for (const t of doomed) { await api.del(`${base}/${t.id}`); console.log(`Swept ${t.name}`); }
    console.log(`Sweep done: ${doomed.length} deleted`);
  } else {
    throw Error('usage: tokens.mjs mint <profile> <minutes> | revoke | sweep');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => { console.error(`::error::${error.message}`); process.exit(1); });
}
