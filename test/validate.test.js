import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/validate.js';
import { read, readJson } from './helpers.js';

const EXAMPLES = ['example-tower', 'example-clinic', 'example-warehouse'];

for (const name of EXAMPLES) {
  test(`examples/${name}.json is valid with no warnings`, () => {
    assert.deepEqual(validate(readJson(`examples/${name}.json`)), { valid: true, errors: [], warnings: [] });
  });
}

test('the README example is valid', () => {
  const block = /## Example[\s\S]*?```json\n([\s\S]*?)```/.exec(read('README.md'));
  assert.ok(block, 'README has a json block under "## Example"');
  assert.deepEqual(validate(JSON.parse(block[1])), { valid: true, errors: [], warnings: [] });
});

const tower = () => readJson('examples/example-tower.json');
const place = (doc, id) => doc.places.find((p) => p.id === id);
const portal = (doc, id) => doc.portals.find((p) => p.id === id);
const rule = (doc, id) => doc.rules.find((r) => r.id === id);

// [name, change to the tower example, expected { path, message } in the errors]
const FAILS = [
  ['wrong format', (d) => { d.format = 'building-map/0.2'; }, '/format', 'must be equal to constant'],
  ['unknown field', (d) => { d.building.address = 'x'; }, '/building', 'unknown field "address"'],
  ['missing section', (d) => { delete d.rules; }, '/', 'missing field "rules"'],
  ['id with capitals', (d) => { d.floors[0].id = 'F1'; }, '/floors/0/id', 'must match pattern'],
  ['duplicate id across sections', (d) => { place(d, 'f2-lobby').id = 'f2'; }, '/places/3/id', 'id "f2" is already used at /floors/1/id'],
  ['place on unknown floor', (d) => { place(d, 'f2-lobby').floor = 'f9'; }, '/places/3/floor', 'unknown floor "f9"'],
  ['place with point and polygon', (d) => { place(d, 'f2-lobby').point = [1, 2]; }, '/places/3', 'give either point or polygon, not both'],
  ['place with no geometry', (d) => { delete place(d, 'f2-reception').point; }, '/places/4', 'missing field "point"'],
  ['polygon with 2 points', (d) => { place(d, 'f2-lobby').polygon = [[0, 0], [1, 1]]; }, '/places/3/polygon', 'must NOT have fewer than 3 items'],
  ['unknown place kind', (d) => { place(d, 'f2-lobby').kind = 'hall'; }, '/places/3/kind', 'must be equal to one of the allowed values'],
  ['portal on unknown floor', (d) => { portal(d, 'lift-a').floors.push('f4'); }, '/portals/2/floors/3', 'unknown floor "f4"'],
  ['door on two floors', (d) => { portal(d, 'f1-front-door').floors.push('f2'); }, '/portals/0/floors', 'must NOT have more than 1 items'],
  ['elevator on one floor', (d) => { portal(d, 'lift-a').floors = ['f1']; }, '/portals/2/floors', 'must NOT have fewer than 2 items'],
  ['portal without robots', (d) => { delete portal(d, 'lift-a').robots; }, '/portals/2', 'missing field "robots"'],
  ['rule on unknown place', (d) => { rule(d, 'no-go-server-room').places = ['f2-vault']; }, '/rules/0/places/0', 'unknown place "f2-vault"'],
  ['hours on a no_go rule', (d) => { rule(d, 'no-go-server-room').hours = rule(d, 'kitchen-closed').hours; }, '/rules/0/hours', 'only closed rules may have hours'],
  ['closed rule without hours', (d) => { delete rule(d, 'kitchen-closed').hours; }, '/rules/2', 'missing field "hours"'],
  ['hours without timezone', (d) => { delete d.building.timezone; }, '/rules/2/hours', 'rules with hours need building.timezone'],
  ['bad time', (d) => { rule(d, 'kitchen-closed').hours[0].from = '25:00'; }, '/rules/2/hours/0/from', 'must match pattern'],
  ['alignment on unknown floor', (d) => { d.alignments[0].floor = 'f7'; }, '/alignments/0/floor', 'unknown floor "f7"'],
  ['duplicate alignment', (d) => { d.alignments.push(structuredClone(d.alignments[1])); }, '/alignments/4', 'duplicate alignment for robot "robot-1" on floor "f2" (see /alignments/1)'],
  ['zero scale', (d) => { d.alignments[0].transform.scale = 0; }, '/alignments/0/transform/scale', 'must be > 0'],
];

for (const [name, change, path, message] of FAILS) {
  test(`rejects: ${name}`, () => {
    const doc = tower();
    change(doc);
    const result = validate(doc);
    assert.equal(result.valid, false);
    assert.ok(
      result.errors.some((e) => e.path === path && e.message.startsWith(message)),
      `expected ${path}: ${message}, got ${JSON.stringify(result.errors)}`,
    );
  });
}

test('same robot may have two maps on one floor', () => {
  const doc = tower();
  doc.alignments.push({ ...structuredClone(doc.alignments[1]), map: 'night-map' });
  assert.equal(validate(doc).valid, true);
});

test('warns on a portal robot with no alignment and a no_go point place', () => {
  const doc = tower();
  portal(doc, 'f2-office-3-door').robots = ['robot-9'];
  rule(doc, 'no-go-server-room').places = ['f2-reception'];
  const result = validate(doc);
  assert.equal(result.valid, true);
  assert.deepEqual(result.warnings.map((w) => w.path), ['/portals/1/robots/0', '/rules/0/places/0']);
});
