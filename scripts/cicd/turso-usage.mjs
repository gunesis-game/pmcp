import {pathToFileURL} from 'node:url';
import {loadConfig} from './cloudflare-api.mjs';

// Turso usage check (#24): the release candidate pipeline stops before the
// organization reaches the Free plan's limits. Reads this month's usage of each
// stage database (rc and production, the organization's only two) through the
// Turso Platform API with TURSO_PLATFORM_API_TOKEN, a read-only token pinned to
// the `default` group (the sixth GitHub secret, 2026-12-06), and sums them. A
// group-pinned token is refused organization-level endpoints (usage, plan), so
// usage is read per database and the limits are the Free plan's published ones,
// kept here. Read only: it never changes anything at Turso.
//   check   fails when rows read, rows written or storage reach the threshold

export const ORGANIZATION = 'marchuanv';
export const THRESHOLD = 0.8;
// Turso Free plan, per month: 500 million rows read, 10 million rows written,
// 5 GB storage (taken as 5e9 bytes, the lower reading).
export const FREE_LIMITS = {rows_read: 500e6, rows_written: 10e6, storage_bytes: 5e9};
export const METRICS = [
  {key: 'rows_read', label: 'rows read'},
  {key: 'rows_written', label: 'rows written'},
  {key: 'storage_bytes', label: 'storage bytes'},
];

// Database names from the stage hosts (<name>-<organization>.<region>.turso.io).
export function databaseNames(config = loadConfig()) {
  const names = Object.values(config.stages).map(stage => {
    const label = new URL(stage.database).hostname.split('.')[0];
    if (!label.endsWith('-' + ORGANIZATION)) throw Error(`${label} is not in the ${ORGANIZATION} organization`);
    return label.slice(0, -ORGANIZATION.length - 1);
  });
  if (new Set(names).size !== names.length) throw Error('stage databases must differ');
  return names;
}

// Each database's usage response; the organization's consumption is their sum.
export function sumUsage(bodies) {
  if (!Array.isArray(bodies) || !bodies.length) throw Error('no database usage to sum');
  const totals = Object.fromEntries(METRICS.map(m => [m.key, 0]));
  for (const body of bodies) {
    const usage = body?.total ?? body?.database?.total ?? body?.database?.usage;
    if (!usage || typeof usage !== 'object') throw Error('database usage response has no total');
    for (const m of METRICS) {
      const value = usage?.[m.key] ?? 0;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw Error(`usage ${m.key} is not a count`);
      totals[m.key] += value;
    }
  }
  return {totals, databases: bodies.length};
}

export function usageVerdict(totals, quotas, threshold = THRESHOLD) {
  const lines = METRICS.map(m => {
    const share = totals[m.key] / quotas[m.key];
    return {label: m.label, used: totals[m.key], quota: quotas[m.key], share, over: share >= threshold};
  });
  return {ok: lines.every(l => !l.over), lines};
}

async function get(path, token) {
  const response = await fetch('https://api.turso.tech' + path, {headers: {authorization: 'Bearer ' + token}});
  if (!response.ok) {
    // Turso's error text names the refused permission; it never holds the token.
    const detail = (await response.text().catch(() => '')).replaceAll(token, '[token]').slice(0, 300);
    const refused = response.status === 401 || response.status === 403 ? ': TURSO_PLATFORM_API_TOKEN cannot read it' : '';
    throw Error(`${path} answered ${response.status}${refused}${detail ? ' (' + detail + ')' : ''}`);
  }
  return response.json();
}

async function check() {
  const token = process.env.TURSO_PLATFORM_API_TOKEN;
  if (!token) throw Error('TURSO_PLATFORM_API_TOKEN is required');
  const names = databaseNames();
  const bodies = [];
  for (const name of names) bodies.push(await get(`/v1/organizations/${ORGANIZATION}/databases/${name}/usage`, token));
  const {totals} = sumUsage(bodies);
  const verdict = usageVerdict(totals, FREE_LIMITS);
  console.log(`Turso ${ORGANIZATION}, databases ${names.join(', ')}, Free plan limits, stop at ${THRESHOLD * 100}%:`);
  for (const l of verdict.lines)
    console.log(`${l.over ? 'OVER' : 'ok  '} ${l.label}: ${l.used} of ${l.quota} (${(l.share * 100).toFixed(1)}%)`);
  if (!verdict.ok) throw Error(`Turso usage has reached ${THRESHOLD * 100}% of a Free plan limit; the release candidate stops here`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command] = process.argv.slice(2);
  const run = {check}[command];
  if (!run) { console.error('usage: turso-usage.mjs check'); process.exit(2); }
  run().catch(error => { console.error(error.message); process.exit(1); });
}
