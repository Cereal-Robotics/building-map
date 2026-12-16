import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args) => spawnSync(process.execPath, ['bin/building-map.js', ...args], { cwd: root, encoding: 'utf8' });

test('validate: examples pass with exit 0', () => {
  const r = run('validate', 'examples/example-tower.json', 'examples/example-clinic.json', 'examples/example-warehouse.json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split('\n').filter((l) => l.endsWith(': ok')).length, 3);
});

test('validate: a broken file fails with exit 1 and names the path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'building-map-'));
  try {
    const doc = readJson('examples/example-tower.json');
    doc.places[0].floor = 'nowhere';
    writeFileSync(join(dir, 'bad.json'), JSON.stringify(doc));
    writeFileSync(join(dir, 'not.json'), '{');
    const r = run('validate', join(dir, 'bad.json'), join(dir, 'not.json'));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /bad\.json: error \/places\/0\/floor: unknown floor "nowhere"/);
    assert.match(r.stderr, /not\.json: error \/: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('from-rmf prints the converted map', () => {
  const r = run('from-rmf', 'test/fixtures/example-office.building.yaml');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), readJson('test/fixtures/example-office.expected.json'));
});

test('usage errors exit 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('validate').status, 2);
  assert.equal(run('from-rmf', 'a', 'b').status, 2);
});
