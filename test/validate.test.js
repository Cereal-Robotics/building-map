import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, schema } from '../src/validate.js';
import { nameKey, isBlank } from '../src/names.js';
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
  ['unknown time zone', (d) => { d.building.timezone = 'Mars/Olympus'; }, '/building/timezone', 'unknown time zone "Mars/Olympus"'],
  ['floors out of order', (d) => { d.floors[2].elevation_m = 1; }, '/floors/2/elevation_m', 'floors must be listed lowest first'],
  ['portal floors out of order', (d) => { portal(d, 'lift-a').floors = ['f2', 'f1']; }, '/portals/2/floors/1', 'portal floors must be listed lowest first'],
  ['two places on a floor with one name', (d) => { place(d, 'f2-kitchen').name = 'Office 3'; }, '/places/7/name', 'name "Office 3" is already used by place "f2-office-3"'],
  ['alias equal to another place name once trimmed', (d) => { place(d, 'f2-reception').aliases = [' Office 3\t']; }, '/places/5/name', 'name "Office 3" is already used by place "f2-reception"'],
  ['two floors with one name', (d) => { d.floors[2].aliases = ['Floor 2']; }, '/floors/2/aliases/0', 'name "Floor 2" is already used by floor "f2"'],
  ['two portals with one name', (d) => { portal(d, 'stairs-east').name = 'Lift A'; }, '/portals/3/name', 'name "Lift A" is already used by portal "lift-a"'],
  ['no_go on a point place', (d) => { rule(d, 'no-go-server-room').places = ['f2-reception']; }, '/rules/0/places/0', 'no_go needs an area: place "f2-reception" has a point'],
  ['private on a point place', (d) => { rule(d, 'private-office-3').places = ['f2-reception']; }, '/rules/1/places/0', 'private needs an area: place "f2-reception" has a point'],
  ['hours that start and end at once', (d) => { rule(d, 'kitchen-closed').hours[0].to = '19:00'; }, '/rules/2/hours/0', 'from and to are the same'],
  ...[['no_go', 'f2-server-room', 6], ['private', 'f2-office-3', 5]].flatMap(([kind, id, i]) => [
    [`${kind} room with corners in one line`, (d) => { place(d, id).polygon = [[20, 10], [22, 10], [25, 10]]; }, `/places/${i}/polygon`, 'polygon has no area'],
    [`${kind} room with a repeated corner`, (d) => { place(d, id).polygon = [[20, 10], [25, 10], [25, 10], [20, 15]]; }, `/places/${i}/polygon`, 'corner 2 repeats corner 1'],
    [`${kind} room that repeats its first point`, (d) => { place(d, id).polygon = [[20, 10], [25, 10], [25, 15], [20, 10]]; }, `/places/${i}/polygon`, 'corner 3 repeats corner 0'],
    [`${kind} room whose outline crosses itself`, (d) => { place(d, id).polygon = [[20, 10], [25, 15], [25, 10], [20, 15]]; }, `/places/${i}/polygon`, 'polygon outline crosses or touches itself (edges 0 and 2)'],
    [`${kind} room whose outline folds back`, (d) => { place(d, id).polygon = [[20, 10], [25, 10], [22, 10], [22, 15]]; }, `/places/${i}/polygon`, 'polygon outline crosses or touches itself (edges 0 and 1)'],
    [`${kind} room whose corner touches another edge`, (d) => { place(d, id).polygon = [[20, 10], [25, 10], [25, 15], [22, 10], [20, 15]]; }, `/places/${i}/polygon`, 'polygon outline crosses or touches itself'],
    [`${kind} room with a sliver of no area`, (d) => { place(d, id).polygon = [[20, 10], [25, 10], [20, 10.0000001]]; }, `/places/${i}/polygon`, 'polygon has no area'],
  ]),
  ['blank place name', (d) => { place(d, 'f2-lobby').name = ' \t '; }, '/places/3/name', 'must not be blank'],
  ['blank alias', (d) => { place(d, 'f2-lobby').aliases = ['\u00a0']; }, '/places/3/aliases/0', 'must not be blank'],
  ['blank floor name', (d) => { d.floors[0].name = '  '; }, '/floors/0/name', 'must not be blank'],
  ['blank portal name', (d) => { portal(d, 'lift-a').name = ' '; }, '/portals/2/name', 'must not be blank'],
  ['blank building name', (d) => { d.building.name = '\n'; }, '/building/name', 'must not be blank'],
  ['place names that differ only in Unicode spelling', (d) => { place(d, 'f2-lobby').name = 'Caf\u00e9'; place(d, 'f2-kitchen').name = 'Cafe\u0301'; }, '/places/7/name', 'name "Cafe\u0301" is already used by place "f2-lobby"'],
  ['floor alias equal to another floor name in another Unicode spelling', (d) => { d.floors[0].name = 'Rez-de-chauss\u00e9e'; d.floors[1].aliases = ['Rez-de-chausse\u0301e']; }, '/floors/1/aliases/0', 'name "Rez-de-chausse\u0301e" is already used by floor "f1"'],
  ['portal names that differ only in Unicode spelling', (d) => { portal(d, 'lift-a').name = '\u00c5 lift'; portal(d, 'stairs-east').name = 'A\u030a lift'; }, '/portals/3/name', 'name "A\u030a lift" is already used by portal "lift-a"'],
  ['place name of only a zero-width space', (d) => { place(d, 'f2-lobby').name = '\u200B'; }, '/places/3/name', 'must not be blank'],
  ['alias of only a Hangul filler', (d) => { place(d, 'f2-lobby').aliases = ['\u3164']; }, '/places/3/aliases/0', 'must not be blank'],
  ['floor name of only invisible characters', (d) => { d.floors[1].name = '\u200B\u2060'; }, '/floors/1/name', 'must not be blank'],
  ['portal alias of only a zero-width space', (d) => { portal(d, 'lift-a').aliases = ['\u200B']; }, '/portals/2/aliases/0', 'must not be blank'],
  ['building name of only a zero-width space', (d) => { d.building.name = '\u200B'; }, '/building/name', 'must not be blank'],
  ['polygon too large to check', (d) => { place(d, 'f2-lobby').polygon = [[0, 0], [1e200, 1e200], [2e200, 2e200]]; }, '/places/3/polygon', 'polygon coordinates are too large to check'],
  ['zero scale', (d) => { d.alignments[0].transform.scale = 0; }, '/alignments/0/transform/scale', 'must be > 0.000001'],
  ['scale at the lower bound', (d) => { d.alignments[0].transform.scale = 1e-6; }, '/alignments/0/transform/scale', 'must be > 0.000001'],
  ['scale far below the range', (d) => { d.alignments[0].transform.scale = 1e-310; }, '/alignments/0/transform/scale', 'must be > 0.000001'],
  ['scale above the range', (d) => { d.alignments[0].transform.scale = 1.000001e6; }, '/alignments/0/transform/scale', 'must be <= 1000000'],
  ['place name of only NEXT LINE', (d) => { place(d, 'f2-lobby').name = '\u0085'; }, '/places/3/name', 'must not be blank'],
  ['alias of only NEXT LINE and a Mongolian vowel separator', (d) => { place(d, 'f2-lobby').aliases = ['\u0085\u180e']; }, '/places/3/aliases/0', 'must not be blank'],
  ['floor name of NEXT LINE and a space', (d) => { d.floors[0].name = '\u0085 '; }, '/floors/0/name', 'must not be blank'],
  ['portal name of only a Mongolian vowel separator', (d) => { portal(d, 'lift-a').name = '\u180e'; }, '/portals/2/name', 'must not be blank'],
  ['building name of only NEXT LINE', (d) => { d.building.name = '\u0085'; }, '/building/name', 'must not be blank'],
  ['floor name of NEXT LINE and a zero-width space', (d) => { d.floors[1].name = '\u0085\u200B'; }, '/floors/1/name', 'must not be blank'],
  ['building name of NEXT LINE and a zero-width space', (d) => { d.building.name = '\u200B\u0085'; }, '/building/name', 'must not be blank'],
  ['alias equal to another place name but for a trailing NEXT LINE', (d) => { place(d, 'f2-reception').aliases = ['Office 3\u0085']; }, '/places/5/name', 'name "Office 3" is already used by place "f2-reception"'],
  ['floor alias equal to another floor name but for a leading NEXT LINE', (d) => { d.floors[0].name = 'Ground'; d.floors[1].aliases = ['\u0085Ground']; }, '/floors/1/aliases/0', 'name "\u0085Ground" is already used by floor "f1"'],
  ['portal name equal to another but for a trailing Mongolian vowel separator', (d) => { portal(d, 'lift-a').name = 'Lift'; portal(d, 'stairs-east').name = 'Lift\u180e'; }, '/portals/3/name', 'name "Lift\u180e" is already used by portal "lift-a"'],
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

test('a known IANA name without a slash is a valid building time zone', () => {
  for (const timezone of ['CET', 'Japan', 'EST5EDT', 'Etc/GMT+7', 'UTC']) {
    const doc = tower();
    doc.building.timezone = timezone;
    assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] }, timezone);
  }
});

test('numeric offsets and unknown names are not time zones', () => {
  for (const timezone of ['+07:00', '-0500', 'UTC+7', 'Mars', '', 'Europe/']) {
    const doc = tower();
    doc.building.timezone = timezone;
    const result = validate(doc);
    assert.equal(result.valid, false, timezone);
    assert.equal(result.errors[0].path, '/building/timezone', timezone);
  }
});

test('concave rooms and corners in a straight run stay valid', () => {
  const doc = tower();
  // An L-shaped private office, and a server room with an extra corner midway along one wall.
  place(doc, 'f2-office-3').polygon = [[20, 10], [25, 10], [25, 12], [22, 12], [22, 15], [20, 15]];
  place(doc, 'f2-server-room').polygon = [[26, 10], [28, 10], [30, 10], [30, 15], [26, 15]];
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
});

test('a small room far from the origin keeps its area', () => {
  // A square of side 1/16 m has 1/256 m2 wherever it is; far out, absolute
  // shoelace products lose that to rounding.
  const s = 1 / 16;
  const square = [[0, 0], [s, 0], [s, s], [0, s]];
  const lShape = [[0, 0], [s, 0], [s, s / 2], [s / 2, s / 2], [s / 2, s], [0, s]];
  for (const shift of [0, 2 ** 23]) {
    for (const outline of [square, lShape]) {
      const doc = tower();
      place(doc, 'f2-office-3').polygon = outline.map(([x, y]) => [x + shift, y + shift]);
      assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] }, `shift ${shift}, ${outline.length} corners`);
    }
  }
});

test('same robot may have two maps on one floor', () => {
  const doc = tower();
  doc.alignments.push({ ...structuredClone(doc.alignments[1]), map: 'night-map' });
  assert.equal(validate(doc).valid, true);
});

test('names are compared as written: letter case and other spellings make different names', () => {
  // [first name, second name]: each pair is two different names.
  const PAIRS = [
    ['Lobby', 'lobby'],
    ['Stra\u00dfe', 'STRASSE'],
    ['STRA\u1E9EE', 'Stra\u00dfe'],
    ['K\u0131r', 'Kir'],
    ['Lobby', '\uFF2C\uFF4F\uFF42\uFF42\uFF59'],
  ];
  for (const [a, b] of PAIRS) {
    const doc = tower();
    place(doc, 'f2-lobby').name = a;
    place(doc, 'f2-kitchen').name = b;
    doc.floors[1].aliases = [a];
    doc.floors[2].aliases = [b];
    portal(doc, 'lift-a').name = a;
    portal(doc, 'stairs-east').name = b;
    assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] }, `${a} / ${b}`);
  }
});

test('the same place name on two floors is allowed', () => {
  const doc = tower();
  place(doc, 'f1-entrance').name = 'Lobby';
  assert.equal(validate(doc).valid, true);
});

test('warns on a portal robot with no alignment', () => {
  const doc = tower();
  portal(doc, 'f2-office-3-door').robots = ['robot-9'];
  const result = validate(doc);
  assert.equal(result.valid, true);
  assert.deepEqual(result.warnings, [{ path: '/portals/1/robots/0', message: 'robot "robot-9" has no alignment in this file' }]);
});

test('scales at the edges of the range are valid', () => {
  for (const scale of [1.000001e-6, 1e6]) {
    const doc = tower();
    doc.alignments[0].transform.scale = scale;
    assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] }, String(scale));
  }
});

test('NEXT LINE and the Mongolian vowel separator count as white space in names', () => {
  for (const space of ['\u0085', '\u180e']) {
    assert.equal(isBlank(space), true);
    assert.equal(isBlank(`${space} \u200B${space}`), true);
    assert.equal(isBlank(`a${space}`), false);
    assert.equal(nameKey(`Lobby${space}`), nameKey('Lobby'));
    assert.equal(nameKey(`${space}Lobby${space}\t`), 'Lobby');
    assert.equal(nameKey(`Lob${space}by`), `Lob${space}by`);
  }
  const pattern = new RegExp(schema.$defs.name.pattern, 'u');
  for (const blank of ['\u0085', '\u180e', ' \u0085\t\u3000']) assert.equal(pattern.test(blank), false, JSON.stringify(blank));
  assert.equal(pattern.test('\u0085a'), true);
});
