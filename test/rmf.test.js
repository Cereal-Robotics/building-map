import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromRmf } from '../src/rmf.js';
import { parseYaml } from '../src/yaml.js';
import { validate } from '../src/validate.js';
import { toBuilding, toRobot } from '../src/transform.js';
import { read, readJson } from './helpers.js';

test('converts the fixture to the expected building map', () => {
  const { doc, warnings } = fromRmf(read('test/fixtures/example-office.building.yaml'));
  assert.deepEqual(warnings, []);
  assert.deepEqual(doc, readJson('test/fixtures/example-office.expected.json'));
});

test('round trip: converted map survives JSON and validates', () => {
  const { doc } = fromRmf(read('test/fixtures/example-office.building.yaml'));
  const again = JSON.parse(JSON.stringify(doc));
  assert.deepEqual(again, doc);
  assert.deepEqual(validate(again), { valid: true, errors: [], warnings: [] });
});

const METERS = `
coordinate_system: cartesian_meters
name: tiny
levels:
  ground:
    elevation: 0
    vertices:
      - [1.25, 2.5, 0, desk, {}]
      - [3, 4, 0, ""]
      - [5, 4, 0, ""]
      - [7.5, -1, desk]
    doors:
      - [1, 2, {name: [1, ''], type: [1, hinged]}]
`;

test('cartesian_meters keeps coordinates, keeps y, makes ids unique, names unnamed doors', () => {
  const { doc } = fromRmf(METERS);
  assert.deepEqual(doc.places.map((p) => [p.id, p.point]), [['ground-desk', [1.25, 2.5]], ['ground-desk-2', [7.5, -1]]]);
  assert.deepEqual(doc.portals, [{ id: 'ground-door-1', kind: 'door', name: 'ground door 1', floors: ['ground'], point: [4, 4], robots: 'all' }]);
  assert.equal(validate(doc).valid, true);
});

test('rejects what it cannot convert', () => {
  assert.throws(() => fromRmf('name: x\n'), /no "levels" map/);
  assert.throws(() => fromRmf('coordinate_system: web_mercator\nlevels:\n  a: {}\n'), /not supported/);
  assert.throws(() => fromRmf('levels:\n  a:\n    vertices:\n      - [0, 0, 0, a]\n'), /no measurements/);
});

test('lift serving one level is skipped with a warning', () => {
  const { doc, warnings } = fromRmf(`${METERS}lifts:\n  Lift B:\n    level_doors:\n      ground: [d]\n`);
  assert.equal(doc.portals.length, 1);
  assert.deepEqual(warnings, ['lift "Lift B" serves fewer than 2 levels; skipped']);
});

test('yaml reader: the subset traffic editor writes', () => {
  assert.deepEqual(
    parseYaml(`# c\na: 1 # c\nb:\n- x\n- 'it''s'\nc: {k: [1, 2.5, -3e2, true, null, "q # not comment"], ' s': ~}\nd:\n  - e: 1\n    f: [a,\n      b]\n  - - 1\n`),
    { a: 1, b: ['x', "it's"], c: { k: [1, 2.5, -300, true, null, 'q # not comment'], ' s': null }, d: [{ e: 1, f: ['a', 'b'] }, [1]] },
  );
  const proto = parseYaml('__proto__: {polluted: 1}\n');
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(proto), ['__proto__']);
});

test('yaml reader: rejects what it does not support', () => {
  assert.throws(() => parseYaml('a: &x 1\nb: *x\n'), /line 1: unsupported/);
  assert.throws(() => parseYaml('a: |\n  text\n'), /unsupported/);
  assert.throws(() => parseYaml('a: 1\na: 2\n'), /line 2: duplicate key/);
  assert.throws(() => parseYaml('a: [1, 2\n'), /expected/);
  assert.throws(() => parseYaml('a:\n    b: 1\n  c: 2\n'), /line 3: unexpected indentation/);
  assert.throws(() => parseYaml('a: 1\n---\nb: 2\n'), /one YAML document/);
});

test('alignment transform and its inverse', () => {
  const t = { x: 10, y: 5, yaw_rad: Math.PI / 2, scale: 2 };
  const b = toBuilding([1, 0], t);
  assert.ok(Math.abs(b[0] - 10) < 1e-9 && Math.abs(b[1] - 7) < 1e-9);
  const r = toRobot(toBuilding([3.2, -1.7], t), t);
  assert.ok(Math.abs(r[0] - 3.2) < 1e-9 && Math.abs(r[1] + 1.7) < 1e-9);
});
