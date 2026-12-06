import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {test} from 'node:test';

// The history cleanup is a plugin: every workflow except the cleanup itself ends
// with it, and the cleanup runs only when a workflow calls it.
const dir = new URL('../../.github/workflows/', import.meta.url);
const self = 'maintenance-workflow-history.yml';
const uses = `uses: ./.github/workflows/${self}`;

function parse(name) {
  const lines = readFileSync(new URL(name, dir), 'utf8').split(/\r?\n/);
  const section = key => {
    const start = lines.findIndex(line => line === `${key}:`);
    if (start < 0) return [];
    const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
    return lines.slice(start + 1, end < 0 ? undefined : end);
  };
  const triggers = section('on').map(line => /^  ([a-z_]+):/.exec(line)?.[1]).filter(Boolean);
  const jobs = {};
  let current;
  for (const line of section('jobs')) {
    const id = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line)?.[1];
    if (id) jobs[current = id] = [];
    else if (current) jobs[current].push(line);
  }
  return {triggers, jobs};
}

const workflows = readdirSync(dir).filter(name => /\.ya?ml$/.test(name)).sort();

test('the cleanup runs only when a workflow calls it', () => {
  assert.deepEqual(parse(self).triggers, ['workflow_call']);
  assert.ok(!Object.values(parse(self).jobs).flat().some(line => line.includes(uses)), 'the cleanup must not call itself');
});

test('every workflow except the cleanup ends with the cleanup', () => {
  for (const name of workflows.filter(name => name !== self)) {
    const {jobs} = parse(name);
    const callers = Object.entries(jobs).filter(([, body]) => body.some(line => line.trim() === uses));
    assert.equal(callers.length, 1, `${name} must call the history cleanup exactly once`);
    const [id, body] = callers[0];
    const text = body.join('\n');
    assert.match(text, /^    if: .*always\(\)/m, `${name}: the cleanup must run always()`);
    assert.match(text, /^    permissions:\n      actions: write\n      contents: read$/m, `${name}: the cleanup needs actions: write and contents: read only`);
    const needs = /^    needs: \[?([^\]\n]*)\]?$/m.exec(text)?.[1].split(',').map(s => s.trim()).filter(Boolean) ?? [];
    assert.deepEqual(needs.sort(), Object.keys(jobs).filter(job => job !== id).sort(), `${name}: the cleanup must need every other job`);
  }
});
