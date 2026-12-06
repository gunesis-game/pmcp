import {execFileSync} from 'node:child_process';
import {appendFileSync, readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {qualifiedCiNote} from '../ci/evidence-note.mjs';
import {missing as oauthMissing} from '../e2e-oauth2/verdict.mjs';

// Release-candidate evidence and the promotion gate (#24 step 6). The release
// candidate pipeline appends a release-candidate record to the commit's evidence
// note when every job passed; the promote pipeline's first job reads the note and
// refuses the commit unless every required record is there for that exact commit
// (principle 4: the evidence is mechanical, nobody inspects it). Promotions and
// rollbacks append their own records, which rollback reads.
//   rc-note <bundle-sha256>      prints the release-candidate record (GITHUB_* env)
//   gate <sha> <repo>            note on stdin; fails with the missing items, or
//                                writes bundle_sha256 to GITHUB_OUTPUT
//   promotion-note <sha> <version-id> <bundle-sha256> <tag>
//   rollback-note <from-sha> <to-sha> <version-id>
//   rollback-target <history.json> <sha|->
//                                picks the version rollback deploys (notes read with git)

export const repository = 'gunesis-game/pmcp';
export const rcHeader = 'PMCP release-candidate evidence v1';
export const promotionHeader = 'PMCP promotion evidence v1';
export const rollbackHeader = 'PMCP rollback evidence v1';
const oauthHeader = 'PMCP e2e-oauth2 evidence v1';
// The release-candidate jobs, in pipeline order; the record exists only when all passed.
export const rcPassed = 'passed: Turso usage, rc database reset, deploy rc, integration (rc database), e2e-turso, e2e-oauth2 normal, e2e-oauth2 s2-drill';
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const runLine = /^run: (https:\/\/github\.com\/gunesis-game\/pmcp\/actions\/runs\/[1-9]\d*) \(attempt [1-9]\d*\)$/;

function runOf(env) {
  for (const key of ['GITHUB_SHA', 'GITHUB_REF', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY']) {
    if (!env[key]) throw Error(`Missing ${key}.`);
  }
  if (env.GITHUB_REPOSITORY !== repository) throw Error('Unexpected repository.');
  if (env.GITHUB_REF !== 'refs/heads/main') throw Error('Evidence is recorded for main only.');
  return `run: ${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID} (attempt ${env.GITHUB_RUN_ATTEMPT})`;
}

export function composeRcNote({env, bundle, commit = env.GITHUB_SHA, recorded = new Date().toISOString()}) {
  if (!sha.test(commit ?? '')) throw Error('The commit must be a full SHA.');
  if (!digest.test(bundle ?? '')) throw Error('The bundle digest must be a sha256.');
  return [rcHeader, 'commit: ' + commit, 'ref: refs/heads/main', runOf(env), 'recorded_utc: ' + recorded,
    'bundle sha256: ' + bundle, rcPassed].join('\n') + '\n';
}

export function composePromotionNote({env, commit, version, bundle, tag, recorded = new Date().toISOString()}) {
  if (!sha.test(commit ?? '') || !uuid.test(version ?? '') || !digest.test(bundle ?? '') || !/^v\d+\.\d+\.\d+$/.test(tag ?? '')) {
    throw Error('Invalid promotion record.');
  }
  return [promotionHeader, 'commit: ' + commit, 'ref: refs/heads/main', runOf(env), 'recorded_utc: ' + recorded,
    'stage: production', 'worker version: ' + version, 'bundle sha256: ' + bundle, 'tag: ' + tag,
    'smoke: passed (Access challenge, discovery, active version)'].join('\n') + '\n';
}

export function composeRollbackNote({env, from, to, version, recorded = new Date().toISOString()}) {
  if (!sha.test(from ?? '') || !sha.test(to ?? '') || from === to || !uuid.test(version ?? '')) throw Error('Invalid rollback record.');
  return [rollbackHeader, 'commit: ' + from, 'ref: refs/heads/main', runOf(env), 'recorded_utc: ' + recorded,
    'stage: production', 'rolled back to: ' + to, 'worker version: ' + version,
    'smoke: passed (Access challenge, discovery, active version)'].join('\n') + '\n';
}

// The note's records with the given header, each as its lines. Records are never
// merged: a field counts only inside its own record.
export function records(note, header) {
  if (typeof note !== 'string' || note.length > 1048576) return [];
  return note.replace(/\r\n/g, '\n').split(new RegExp('^' + header + '$', 'm')).slice(1)
    .map(block => block.split(/\n\n|\n(?=PMCP )/)[0].trim().split('\n'));
}

function rcRecord(lines, commit) {
  const [c, ref, run, time, bundle, passed] = lines;
  const runUrl = run?.match(runLine)?.[1];
  if (lines.length !== 6 || c !== 'commit: ' + commit || ref !== 'ref: refs/heads/main' || !runUrl ||
      !/^recorded_utc: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) || passed !== rcPassed) return null;
  const value = bundle?.match(/^bundle sha256: ([a-f0-9]{64})$/)?.[1];
  return value ? {run: runUrl, bundle: value} : null;
}

function oauthPassed(lines, commit, run, mode) {
  return lines[0] === 'commit: ' + commit && lines[1] === 'ref: refs/heads/main' &&
    lines.some(line => line.match(runLine)?.[1] === run) && lines.includes('mode: ' + mode) &&
    oauthMissing(mode, lines.join('\n')).length === 0;
}

// What the gate finds missing for the commit; empty means it may be promoted. The
// newest release-candidate record that has both e2e-oauth2 runs of its own CI run wins.
export function promotionGate(note, commit, repo = repository) {
  if (!sha.test(commit ?? '') || repo !== repository) return {missing: ['a full commit SHA of ' + repository]};
  const missing = [];
  if (!qualifiedCiNote(note, commit, repo)) missing.push('CI evidence (build, unit tests, audit clean, integration tests)');
  const candidates = records(note, rcHeader).map(lines => rcRecord(lines, commit)).filter(Boolean);
  if (!candidates.length) {
    missing.push('release-candidate record (deploy rc, integration, e2e-turso and both e2e-oauth2 runs passed)');
    return {missing};
  }
  const oauth = records(note, oauthHeader);
  const complete = candidates.reverse().find(rc => ['normal', 's2-drill'].every(mode =>
    oauth.some(lines => oauthPassed(lines, commit, rc.run, mode))));
  if (!complete) {
    missing.push('e2e-oauth2 normal and S2 drill records with every check observed, from the release-candidate run');
    return {missing};
  }
  return {missing, bundle: complete.bundle, run: complete.run};
}

// True when a rollback moved production away from the commit.
export function rolledBack(note, commit) {
  return records(note, rollbackHeader).some(lines => lines[0] === 'commit: ' + commit);
}

export function promoted(note, commit) {
  return records(note, promotionHeader).some(lines => lines[0] === 'commit: ' + commit);
}

// The version rollback deploys. history: production's single-version deployments,
// newest first ({version, commit}); the first is the active one. The target is an
// earlier version whose commit differs from the active one and was promoted: the
// requested commit, or else the newest one production was not rolled back from.
export function rollbackTarget(history, noteOf, requested) {
  const [current, ...earlier] = history ?? [];
  if (!sha.test(current?.commit ?? '')) throw Error('production has no active version built from a commit');
  if (requested !== undefined && !sha.test(requested)) throw Error('the requested commit must be a full SHA');
  if (requested === current.commit) throw Error(`${requested} is already active`);
  const target = earlier.find(entry => sha.test(entry?.commit ?? '') && uuid.test(entry.version ?? '') &&
    entry.commit !== current.commit && promoted(noteOf(entry.commit), entry.commit) &&
    (requested !== undefined ? entry.commit === requested : !rolledBack(noteOf(entry.commit), entry.commit)));
  if (!target) throw Error(requested !== undefined ? `${requested} has no promoted production version to return to`
    : 'no earlier promoted production version to return to');
  return {from: current.commit, to: target.commit, version: target.version};
}

function noteFromGit(commit) {
  try {
    return execFileSync('git', ['notes', '--ref=ci-evidence', 'show', commit], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
  } catch { return ''; }
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function main([command, ...args]) {
  const env = process.env;
  if (command === 'rc-note' && args.length === 1) {
    process.stdout.write(composeRcNote({env, bundle: args[0]}));
  } else if (command === 'gate' && args.length === 2) {
    const {missing, bundle, run} = promotionGate(readFileSync(0, 'utf8'), args[0], args[1]);
    if (missing.length) {
      for (const item of missing) console.error(`::error::missing for ${args[0]}: ${item}`);
      process.exit(1);
    }
    console.log(`Release-candidate evidence complete for ${args[0]} (${run}); bundle sha256 ${bundle}`);
    output('bundle_sha256', bundle);
  } else if (command === 'promotion-note' && args.length === 4) {
    process.stdout.write(composePromotionNote({env, commit: args[0], version: args[1], bundle: args[2], tag: args[3]}));
  } else if (command === 'rollback-note' && args.length === 3) {
    process.stdout.write(composeRollbackNote({env, from: args[0], to: args[1], version: args[2]}));
  } else if (command === 'rollback-target' && args.length === 2) {
    const target = rollbackTarget(JSON.parse(readFileSync(args[0], 'utf8')), noteFromGit, args[1] === '-' ? undefined : args[1]);
    console.log(`Rollback from ${target.from} to ${target.to} (version ${target.version})`);
    for (const [name, value] of Object.entries(target)) output(name, value);
  } else {
    throw Error('usage: promotion.mjs rc-note <bundle> | gate <sha> <repo> | promotion-note <sha> <version> <bundle> <tag> | rollback-note <from> <to> <version> | rollback-target <history.json> <sha|->');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`::error::${error.message}`); process.exit(1); }
}
