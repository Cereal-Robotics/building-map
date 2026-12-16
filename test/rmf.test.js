import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromRmf } from '../src/rmf.js';
import { parseYaml } from '../src/yaml.js';
import { validate } from '../src/validate.js';
import { toBuilding, toRobot } from '../src/transform.js';
import { read, readJson } from './helpers.js';

test('converts the fixture to the expected building map', () => {
  const { doc, warnings } = fromRmf(read('test/fixtures/example-office.building.yaml'));
  assert.deepEqual(warnings, ['2 portals have robots: [] (no robot may use them); list the robots that may']);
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

test('cartesian_meters keeps coordinates, keeps y, drops a repeated name, names unnamed doors, allows no robot', () => {
  const { doc, warnings } = fromRmf(METERS);
  assert.deepEqual(doc.places.map((p) => [p.id, p.point]), [['ground-desk', [1.25, 2.5]]]);
  assert.deepEqual(doc.portals, [{ id: 'ground-door-1', kind: 'door', name: 'ground door 1', floors: ['ground'], point: [4, 4], robots: [] }]);
  assert.match(warnings[0], /two places named "desk"; kept the first/);
  assert.match(warnings[1], /1 portals have robots: \[\]/);
  assert.equal(validate(doc).valid, true);
});

test('rejects what it cannot convert', () => {
  assert.throws(() => fromRmf('name: x\n'), /no "levels" map/);
  assert.throws(() => fromRmf('coordinate_system: web_mercator\nlevels:\n  a: {}\n'), /not supported/);
  assert.throws(() => fromRmf('levels:\n  a:\n    vertices:\n      - [0, 0, 0, a]\n'), /no measurements/);
});

const TWO = (fiducialsUp, lift) => `
coordinate_system: cartesian_meters
levels:
  a:
    elevation: 0
    fiducials: [[10, 10, F1], [20, 10, F2]]
  b:
    elevation: 4
    fiducials: ${fiducialsUp}
lifts:
  L:
    x: 1
    y: 2
${lift}
`;

test('a lift becomes a portal only on levels where it has doors', () => {
  const both = fromRmf(TWO('[]', '    level_doors: {a: [d], b: [d]}'));
  assert.deepEqual(both.doc.portals.map((p) => [p.id, p.floors, p.point, p.robots]), [['l', ['a', 'b'], [1, 2], []]]);
  for (const lift of ['    level_doors: {a: [d]}', '    level_doors: {}', '    depth: 2']) {
    const { doc, warnings } = fromRmf(TWO('[]', lift));
    assert.deepEqual(doc.portals, []);
    assert.deepEqual(warnings, ['lift "L" has doors on fewer than 2 levels; skipped']);
  }
});

test('levels offset by fiducials are refused, aligned ones convert', () => {
  assert.throws(() => fromRmf(TWO('[[510, 510, F1]]', '')), /levels "b" and "a" are not in one frame \(fiducial "F1" is 707\.11 m apart\)/);
  assert.ok(!fromRmf(TWO('[[10.1, 10, F1], [20, 10, F2]]', '')).warnings.some((w) => /fiducial/.test(w)));
  assert.match(fromRmf(TWO('[[0, 0, F9]]', '')).warnings[0], /level "b" has fiducials but none match level "a"/);
});

test('yaml reader: the subset traffic editor writes', () => {
  assert.deepEqual(
    parseYaml(`# c\na: 1 # c\nb:\n- x\n- 'it''s'\nc: {k: [1, 2.5, -3e2, true, null, "q # not comment"], ' s': ~}\nd:\n  - e: 1\n    f: [a,\n      b]\n  - - 1\n`),
    { a: 1, b: ['x', "it's"], c: { k: [1, 2.5, -300, true, null, 'q # not comment'], ' s': null }, d: [{ e: 1, f: ['a', 'b'] }, [1]] },
  );
  assert.deepEqual(parseYaml("- [1, 2, 0, Kid's room]\n- [3, 4, 0, x]\n"), [[1, 2, 0, "Kid's room"], [3, 4, 0, 'x']]);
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
