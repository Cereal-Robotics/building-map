import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromRmf } from '../src/rmf.js';
import { parseYaml, entriesInOrder } from '../src/yaml.js';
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
      - [7.5, -1, sofa]
    doors:
      - [1, 2, {name: [1, side door], type: [1, hinged]}]
`;

test('cartesian_meters keeps coordinates and y, reads both vertex forms, allows no robot', () => {
  const { doc, warnings } = fromRmf(METERS);
  assert.deepEqual(doc.places.map((p) => [p.id, p.point]), [['ground-desk', [1.25, 2.5]], ['ground-sofa', [7.5, -1]]]);
  assert.deepEqual(doc.portals, [{ id: 'side-door', kind: 'door', name: 'side door', floors: ['ground'], point: [4, 4], robots: [] }]);
  assert.deepEqual(warnings, ['1 portals have robots: [] (no robot may use them); list the robots that may']);
  assert.equal(validate(doc).valid, true);
});

const ONE = (vertices, doors = '[]', lifts = '{}') => `
coordinate_system: cartesian_meters
levels:
  ground:
    vertices: ${vertices}
    doors: ${doors}
lifts: ${lifts}
`;

test('ids come from names, so reordering and inserting keep the published ids', () => {
  const ids = (yaml) => {
    const { doc } = fromRmf(yaml);
    return Object.fromEntries([...doc.places, ...doc.portals].map((p) => [p.name, [p.id, p.point]]));
  };
  const before = ids(ONE('[[0, 0, 0, Room A], [1, 0, 0, ""], [2, 0, 0, ""]]', '[[1, 2, {name: [1, Front]}]]'));
  const after = ids(
    ONE(
      '[[5, 5, 0, Lab], [1, 0, 0, ""], [2, 0, 0, ""], [0, 0, 0, Room A], [3, 0, 0, ""]]',
      '[[2, 4, {name: [1, Back]}], [1, 2, {name: [1, Front]}]]',
    ),
  );
  assert.deepEqual(before, { 'Room A': ['ground-room-a', [0, 0]], Front: ['front', [1.5, 0]] });
  assert.deepEqual(after, { ...before, Lab: ['ground-lab', [5, 5]], Back: ['back', [2.5, 0]] });
});

test('names that would share an id, or give none, are refused in any order', () => {
  for (const vertices of ['[[0, 0, 0, Room A], [1, 0, 0, Room-A]]', '[[1, 0, 0, Room-A], [0, 0, 0, Room A]]']) {
    assert.throws(() => fromRmf(ONE(vertices)), /place "Room[- ]A" on level "ground" and place "Room[- ]A" on level "ground" would both get id "ground-room-a"; rename one/);
  }
  const long = 'x'.repeat(50);
  assert.throws(() => fromRmf(ONE(`[[0, 0, 0, ${long}1], [1, 0, 0, ${long}2]]`)), /would both get id "ground-x{41}"/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, a], [1, 0, 0, b]]', '[[0, 1, {name: [1, Ground]}]]')), /door "Ground" and level "ground" would both get id "ground"/);
  const liftNamedLikeALevel = 'coordinate_system: cartesian_meters\nlevels: {a: {elevation: 0}, b: {elevation: 4}}\nlifts: {A: {doors: {d: {}}, level_doors: {a: [d], b: [d]}}}\n';
  assert.throws(() => fromRmf(liftNamedLikeALevel), /lift "A" and level "a" would both get id "a"/);
  assert.throws(() => fromRmf('coordinate_system: cartesian_meters\nlevels:\n  "***": {}\n'), /level "\*\*\*" has no Latin letters or digits to make an id from; rename it/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, Desk], [1, 0, 0, desk]]')), /level "ground" has two places named "desk"; rename one/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, "Caf\\xE9"], [1, 0, 0, "Cafe\\u0301"]]')), /level "ground" has two places named "Cafe\u0301"; rename one/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, a], [1, 0, 0, b]]', '[[0, 1, {name: [1, ""]}]]')), /level "ground" door 1 has no name; name it in the traffic editor/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, a], [1, 0, 0, b]]', '[[0, 1, {name: [1, "\\u200B"]}]]')), /level "ground" door 1 has no name/);
  // A name only in another script says why, instead of clashing with the floor id.
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, "\\u5927\\u5802"]]')), /place "\u5927\u5802" on level "ground" has no Latin letters or digits/);
  assert.throws(() => fromRmf(ONE('[[0, 0, 0, Lobby], [1, 0, 0, "\\uFF2C\\uFF4F\\uFF42\\uFF42\\uFF59"]]')), /level "ground" has two places named "\uFF2C\uFF4F\uFF42\uFF42\uFF59"; rename one/);
  // A vertex named only with invisible characters is an unnamed vertex.
  assert.deepEqual(fromRmf(ONE('[[0, 0, 0, "\\u200B"], [1, 0, 0, a]]')).doc.places.map((p) => p.id), ['ground-a']);
});

test('a blank building name falls back to the file name', () => {
  for (const name of ['""', '"  "', '"\\u200B"']) {
    const { doc } = fromRmf(`coordinate_system: cartesian_meters\nname: ${name}\nlevels: {a: {}}\n`, { fallbackName: 'example-office' });
    assert.deepEqual(doc.building, { id: 'example-office', name: 'example-office' }, name);
  }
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
    doors: {d: {width: 1}, e: {width: 1}}
${lift}
`;

test('a lift becomes a portal only on levels where it has doors', () => {
  const both = fromRmf(TWO('[]', '    level_doors: {a: [d], b: [d]}'));
  assert.deepEqual(both.doc.portals.map((p) => [p.id, p.floors, p.point, p.robots]), [['l', ['a', 'b'], [1, 2], []]]);
  for (const lift of ['    level_doors: {a: [d]}', '    level_doors: {}', '    depth: 2', '    level_doors: {a: [d], b: []}', '    level_doors: {a: [d, e], b:}']) {
    const { doc, warnings } = fromRmf(TWO('[]', lift));
    assert.deepEqual(doc.portals, []);
    assert.deepEqual(warnings, ['lift "L" has doors on fewer than 2 levels; skipped']);
  }
});

test('a lift door the lift does not declare is refused, not counted', () => {
  assert.throws(() => fromRmf(TWO('[]', '    level_doors: {a: [d], b: [z]}')), /lift "L" lists door "z" on level "b", but the lift has no such door/);
  assert.throws(() => fromRmf(TWO('[]', '    level_doors: {a: [d], b: d}')), /level_doors for level "b" is not a list/);
  assert.throws(() => fromRmf(TWO('[]', '    level_doors: [a, b]')), /level_doors is not a map/);
});

test('levels offset by fiducials are refused, aligned ones convert', () => {
  assert.throws(() => fromRmf(TWO('[[510, 510, F1]]', '')), /levels "a" and "b" are not in one frame \(fiducial "F1" is 707\.11 m apart\)/);
  assert.ok(!fromRmf(TWO('[[10.1, 10, F1], [20, 10, F2]]', '')).warnings.some((w) => /fiducial/.test(w)));
  assert.match(fromRmf(TWO('[[0, 0, F9]]', '')).warnings[0], /level "b" has fiducials but none link it to reference level "a"/);
});

const THREE = (a, b, c) => `
coordinate_system: cartesian_meters
levels:
  a: {elevation: 0, fiducials: ${a}}
  b: {elevation: 4, fiducials: ${b}}
  c: {elevation: 8, fiducials: ${c}}
`;

test('every observation of a fiducial is checked, on every level, before rounding', () => {
  // b and c disagree on F2, which a lacks, while both agree with a on F1.
  assert.throws(() => fromRmf(THREE('[[0, 0, F1]]', '[[0, 0, F1], [5, 5, F2]]', '[[0, 0, F1], [9, 9, F2]]')), /levels "b" and "c" are not in one frame \(fiducial "F2" is 5\.66 m apart\)/);
  // A repeated fiducial is not overwritten by its last observation.
  assert.throws(() => fromRmf(THREE('[[0, 0, F1]]', '[[3, 0, F1], [0, 0, F1]]', '[]')), /levels "a" and "b" are not in one frame \(fiducial "F1" is 3\.00 m apart\)/);
  assert.throws(() => fromRmf(THREE('[[0, 0, F1], [1, 0, F1]]', '[]', '[]')), /level "a" has fiducial "F1" twice, 1\.00 m apart/);
  // 0.2504 m apart rounds to 0.25 in the output but is over the limit.
  assert.throws(() => fromRmf(THREE('[[0, 0, F1]]', '[[0.2504, 0, F1]]', '[]')), /fiducial "F1" is 0\.25 m apart/);
  assert.deepEqual(fromRmf(THREE('[[0, 0, F1]]', '[[0.25, 0, F1]]', '[]')).warnings, []);
  // c links to a through b, so it is checked and not warned about.
  assert.deepEqual(fromRmf(THREE('[[0, 0, F1]]', '[[0, 0, F1], [5, 5, F2]]', '[[5.1, 5, F2]]')).warnings, []);
  assert.deepEqual(fromRmf(THREE('[[0, 0, F1]]', '[]', '[[5, 5, F2]]')).warnings, ['level "c" has fiducials but none link it to reference level "a"; check it lines up']);
});

// Two levels drawn at different scales: top at 0.10 m/pixel, low at 0.05.
const SCALES = (head, lift) => `
coordinate_system: reference_image
${head}
levels:
  top:
    elevation: 4
    measurements: [[0, 1, {distance: [3, 10]}]]
    vertices: [[0, 0, 0, ""], [100, 0, 0, ""]]
  low:
    elevation: 0
    measurements: [[0, 1, {distance: [3, 5]}]]
    vertices: [[0, 0, 0, ""], [100, 0, 0, ""]]
lifts:
  L:
    x: 100
    y: 0
    doors: {d: {width: 1}}
    level_doors: {top: [d], low: [d]}
${lift}
`;

test('a lift position is read on the building reference level unless the lift names its own', () => {
  const at = (head, lift) => fromRmf(SCALES(head, lift)).doc.portals[0].point;
  // No reference named: the first declared level, not the lowest one.
  assert.deepEqual(at('', ''), [10, 0]);
  assert.deepEqual(at('reference_level_name: top', ''), [10, 0]);
  assert.deepEqual(at('reference_level_name: low', ''), [5, 0]);
  assert.deepEqual(at('reference_level_name: top', '    reference_floor_name: low'), [5, 0]);
  assert.deepEqual(at('reference_level_name: low', '    reference_floor_name: top'), [10, 0]);
  assert.throws(() => fromRmf(SCALES('reference_level_name: roof', '')), /reference_level_name "roof" is not a level in the file/);
  assert.throws(() => fromRmf(SCALES('', '    reference_floor_name: roof')), /lift "L": reference_floor_name "roof" is not a level in the file/);
});

test('levels keep file order when their names look like numbers', () => {
  // "2" is declared first, so it is the reference level, though JavaScript lists "1" first.
  const yaml = (head) => `
coordinate_system: reference_image
${head}
levels:
  "2":
    elevation: 0
    measurements: [[0, 1, {distance: [3, 10]}]]
    vertices: [[0, 0, 0, ""], [100, 0, 0, ""]]
  "1":
    elevation: 0
    measurements: [[0, 1, {distance: [3, 5]}]]
    vertices: [[0, 0, 0, ""], [100, 0, 0, ""]]
lifts:
  L:
    x: 100
    y: 0
    doors: {d: {width: 1}}
    level_doors: {"1": [d], "2": [d]}
`;
  const { doc } = fromRmf(yaml(''));
  assert.deepEqual(doc.portals[0].point, [10, 0]);
  // Equal elevations keep file order too.
  assert.deepEqual(doc.floors.map((f) => f.id), ['2', '1']);
  assert.deepEqual(fromRmf(yaml('reference_level_name: "1"')).doc.portals[0].point, [5, 0]);
  assert.deepEqual(entriesInOrder(parseYaml('b: 1\n"2": 2\na: 3\n"1": 4\n')), [['b', 1], ['2', 2], ['a', 3], ['1', 4]]);
  assert.deepEqual(entriesInOrder(parseYaml('{b: 1, "2": 2, "1": 3}\n')), [['b', 1], ['2', 2], ['1', 3]]);
  assert.throws(() => fromRmf('coordinate_system: cartesian_meters\nlevels: {a: {}}\nlifts: [x]\n'), /"lifts" is not a map/);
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

test('yaml reader: YAML double-quoted escapes, as yaml.dump writes non-ASCII names', () => {
  assert.deepEqual(
    parseYaml(String.raw`a: "Caf\xE9 \u00e9\U0001F600 \t\"\\\/\N\_\0\e"` + '\n'),
    { a: 'Caf\u00e9 \u00e9\u{1F600} \t"\\/\u0085\u00a0\u0000\u001b' },
  );
  assert.deepEqual(parseYaml(String.raw`{"\x41": ["\uD83D\uDE00"]}` + '\n'), { A: ['\u{1F600}'] });
  for (const bad of [String.raw`"\q"`, String.raw`"\x4"`, String.raw`"\U00110000"`, String.raw`"end\"`]) {
    assert.throws(() => parseYaml(`a: ${bad}\n`), /unsupported escape|out of range|unterminated/, bad);
  }
});

test('yaml reader: a flow node on its own line reads like the same node inline', () => {
  const inline = 'levels: {ground: {elevation: 0}}\nname: x\n';
  const expected = { levels: { ground: { elevation: 0 } }, name: 'x' };
  assert.deepEqual(parseYaml(inline), expected);
  assert.deepEqual(parseYaml('levels:\n  {ground: {elevation: 0}}\nname: x\n'), expected);
  assert.deepEqual(parseYaml('levels:\n  {ground:\n    {elevation: 0}}\nname:\n  "x"\n'), expected);
  assert.deepEqual(parseYaml('{levels: {ground: {elevation: 0}},\n name: x}\n'), expected);
  assert.deepEqual(parseYaml('- \n  [1, 2]\n- {a: b}\n'), [[1, 2], { a: 'b' }]);
  // What the reader refuses inline it refuses on its own line too.
  assert.throws(() => parseYaml('{a: 1, a: 2}\n'), /duplicate key "a"/);
  assert.throws(() => parseYaml('a:\n  {b: 1, b: 2}\n'), /duplicate key "b"/);
  assert.throws(() => parseYaml('a:\n  [&x 1]\n'), /unsupported YAML syntax/);
  assert.throws(() => parseYaml('a:\n  plain\n  more\n'), /unexpected indentation/);
  assert.throws(() => parseYaml('{a: 1}\nb: 2\n'), /unexpected indentation/);
});

test('converter: escaped names and equivalent block and flow documents give one map', () => {
  const block = String.raw`coordinate_system: cartesian_meters
name: "Caf\xE9 Tower"
levels:
  "Niveau \xE9":
    elevation: 0
    vertices:
      - [1, 2, 0, "Salle \U0001F600"]
`;
  const flowRoot = String.raw`{coordinate_system: cartesian_meters, name: "Caf\xE9 Tower", levels: {"Niveau \xE9": {elevation: 0, vertices: [[1, 2, 0, "Salle \U0001F600"]]}}}`;
  const flowUnder = String.raw`coordinate_system: cartesian_meters
name: "Caf\xE9 Tower"
levels:
  {"Niveau \xE9": {elevation: 0,
    vertices: [[1, 2, 0, "Salle \U0001F600"]]}}
`;
  const { doc } = fromRmf(block);
  assert.equal(doc.building.name, 'Caf\u00e9 Tower');
  assert.deepEqual(doc.floors, [{ id: 'niveau-e', name: 'Niveau \u00e9', elevation_m: 0 }]);
  assert.deepEqual(doc.places.map((p) => [p.id, p.name, p.point]), [['niveau-e-salle', 'Salle \u{1F600}', [1, 2]]]);
  assert.equal(validate(doc).valid, true);
  assert.deepEqual(fromRmf(flowRoot), fromRmf(block));
  assert.deepEqual(fromRmf(flowUnder), fromRmf(block));
});

test('alignment transform and its inverse', () => {
  const t = { x: 10, y: 5, yaw_rad: Math.PI / 2, scale: 2 };
  const b = toBuilding([1, 0], t);
  assert.ok(Math.abs(b[0] - 10) < 1e-9 && Math.abs(b[1] - 7) < 1e-9);
  const r = toRobot(toBuilding([3.2, -1.7], t), t);
  assert.ok(Math.abs(r[0] - 3.2) < 1e-9 && Math.abs(r[1] + 1.7) < 1e-9);
});
