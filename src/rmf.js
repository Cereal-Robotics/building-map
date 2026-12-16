// Convert an Open-RMF traffic editor .building.yaml into a building-map document.
// Mapping: levels -> floors, named vertices -> places (points), doors -> door
// portals, lifts -> elevator portals. Walls, lanes, floor polygons and crowd
// settings stay in the Open-RMF file; they belong to navigation, not here.

import { parseYaml, entriesInOrder } from './yaml.js';
import { nameKey, isBlank } from './names.js';

export function fromRmf(yamlText, { fallbackName = 'building' } = {}) {
  const src = parseYaml(yamlText);
  if (!isMap(src) || !isMap(src.levels)) throw new Error('not an Open-RMF building file: no "levels" map');
  const warnings = [];
  // Ids come from names alone, never from the order things appear in the
  // file, so they stay put when the file is edited. Two things whose names
  // give one id, or a name that gives none, are refused: rename them.
  const owners = new Map();
  const claimId = (text, what, prefix) => {
    const own = slug(text);
    if (!own) throw new Error(`${what} has no Latin letters or digits to make an id from; rename it`);
    const id = prefix ? slug(`${prefix}-${own}`) : own;
    if (owners.has(id)) throw new Error(`${what} and ${owners.get(id)} would both get id "${id}"; rename one`);
    owners.set(id, what);
    return id;
  };

  const name = src.name == null || isBlank(src.name) ? fallbackName : String(src.name);
  const doc = {
    format: 'building-map/0.1',
    building: { id: slug(name) || 'building', name },
    floors: [],
    places: [],
    portals: [],
    rules: [],
    alignments: [],
  };

  const coords = src.coordinate_system ?? 'reference_image';
  const declared = entriesInOrder(src.levels).map(([levelName, level], order) => ({ levelName, level: level ?? {}, order }));
  if (declared.length === 0) throw new Error('the file has no levels');
  // Open-RMF's reference level: the one named, else the first declared, before
  // any sorting. Lift positions without their own reference are on it.
  const refName = src.reference_level_name == null ? declared[0].levelName : String(src.reference_level_name);
  if (!declared.some((l) => l.levelName === refName)) throw new Error(`reference_level_name "${refName}" is not a level in the file`);
  const levels = [...declared].sort((a, b) => (num(a.level.elevation) - num(b.level.elevation)) || a.order - b.order);

  const floorOf = new Map();
  for (const { levelName, level } of levels) {
    const id = claimId(levelName, `level "${levelName}"`);
    const exact = levelTransform(levelName, level, coords);
    floorOf.set(levelName, { id, exact, toMeters: (p) => exact(p).map(round) });
    const floor = { id, name: levelName };
    if (typeof level.elevation === 'number') floor.elevation_m = level.elevation;
    doc.floors.push(floor);
  }
  checkOneFrame(declared, floorOf, refName, warnings);

  for (const { levelName, level } of levels) {
    const { id: floor, toMeters } = floorOf.get(levelName);
    const vertices = (level.vertices ?? []).map(readVertex);

    const names = new Set();
    for (const v of vertices) {
      if (isBlank(v.name)) continue;
      const key = nameKey(v.name);
      // Keeping either one would depend on the order of the vertices.
      if (names.has(key)) throw new Error(`level "${levelName}" has two places named "${v.name}"; rename one`);
      names.add(key);
      doc.places.push({
        id: claimId(v.name, `place "${v.name}" on level "${levelName}"`, floor),
        floor,
        name: v.name,
        kind: param(v.params, 'is_charger') === true ? 'charger' : 'stop',
        point: toMeters([v.x, v.y]),
      });
    }

    (level.doors ?? []).forEach((door, i) => {
      const [a, b] = [vertices[door[0]], vertices[door[1]]];
      if (!a || !b) throw new Error(`level "${levelName}" door ${i + 1} points at a missing vertex`);
      // A number from the door's place in the list would change when doors are added.
      const doorName = String(param(door[2], 'name') ?? '').trim();
      if (isBlank(doorName)) throw new Error(`level "${levelName}" door ${i + 1} has no name; name it in the traffic editor`);
      doc.portals.push({
        id: claimId(doorName, `door "${doorName}"`),
        kind: 'door',
        name: doorName,
        floors: [floor],
        point: toMeters([(a.x + b.x) / 2, (a.y + b.y) / 2]),
        robots: [],
      });
    });
  }

  if (src.lifts != null && !isMap(src.lifts)) throw new Error('"lifts" is not a map');
  for (const [liftName, liftOrNull] of entriesInOrder(src.lifts ?? {})) {
    const lift = liftOrNull ?? {};
    const served = servedLevels(liftName, lift, floorOf);
    const liftRef = lift.reference_floor_name == null ? refName : String(lift.reference_floor_name);
    if (!floorOf.has(liftRef)) throw new Error(`lift "${liftName}": reference_floor_name "${liftRef}" is not a level in the file`);
    // Open-RMF lifts stop only where they have doors listed in level_doors.
    const floors = levels.filter((l) => served.has(l.levelName));
    if (floors.length < 2) {
      warnings.push(`lift "${liftName}" has doors on fewer than 2 levels; skipped`);
      continue;
    }
    const ref = floorOf.get(liftRef);
    const portal = {
      id: claimId(liftName, `lift "${liftName}"`),
      kind: 'elevator',
      name: liftName,
      floors: floors.map((l) => floorOf.get(l.levelName).id),
    };
    if (typeof lift.x === 'number' && typeof lift.y === 'number') portal.point = ref.toMeters([lift.x, lift.y]);
    portal.robots = [];
    doc.portals.push(portal);
  }

  // Open-RMF does not say which robots may use a door or lift, so none may
  // until a person lists them.
  if (doc.portals.length > 0) {
    warnings.push(`${doc.portals.length} portals have robots: [] (no robot may use them); list the robots that may`);
  }
  return { doc, warnings };
}

// The levels where a lift has at least one door. Every door named in
// level_doors must be one the lift declares under doors.
function servedLevels(liftName, lift, floorOf) {
  const levelDoors = lift.level_doors ?? {};
  if (!isMap(levelDoors)) throw new Error(`lift "${liftName}": level_doors is not a map`);
  const declared = new Set(Object.keys(isMap(lift.doors) ? lift.doors : {}));
  const served = new Set();
  for (const [l, doors] of entriesInOrder(levelDoors)) {
    if (!floorOf.has(l)) throw new Error(`lift "${liftName}" serves unknown level "${l}"`);
    if (doors == null) continue;
    if (!Array.isArray(doors)) throw new Error(`lift "${liftName}": level_doors for level "${l}" is not a list`);
    for (const d of doors) {
      if (!declared.has(String(d))) throw new Error(`lift "${liftName}" lists door "${d}" on level "${l}", but the lift has no such door`);
    }
    if (doors.length > 0) served.add(l);
  }
  return served;
}

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' ? v : 0);
const round = (n) => Math.round(n * 1000) / 1000 + 0;

// Traffic editor params are { key: [type, value] }.
function param(params, key) {
  const v = isMap(params) ? params[key] : undefined;
  return Array.isArray(v) ? v[1] : v;
}

// [x, y, z, name, params?], or the older [x, y, name, params?].
function readVertex(v) {
  if (!Array.isArray(v) || typeof v[0] !== 'number' || typeof v[1] !== 'number') {
    throw new Error(`bad vertex ${JSON.stringify(v)}`);
  }
  const rest = typeof v[2] === 'number' ? v.slice(3) : v.slice(2);
  const name = rest[0] == null ? '' : String(rest[0]).trim();
  return { x: v[0], y: v[1], name, params: rest[1] };
}

// building-map 0.1 has one frame for every floor. Open-RMF can instead line
// levels up with fiducials; refuse files whose levels are offset that way
// rather than put places in the wrong spot. Every observation of a fiducial,
// on any level and before rounding, must be within 0.25 m of every other.
function checkOneFrame(levels, floorOf, refName, warnings) {
  const seen = new Map();
  const namesOn = new Map();
  for (const { levelName, level } of levels) {
    const own = new Set();
    for (const f of level.fiducials ?? []) {
      if (!Array.isArray(f) || typeof f[0] !== 'number' || typeof f[1] !== 'number' || !f[2]) continue;
      const name = String(f[2]);
      const [x, y] = floorOf.get(levelName).exact([f[0], f[1]]);
      const before = seen.get(name) ?? [];
      for (const o of before) {
        const d = Math.hypot(x - o.x, y - o.y);
        if (d <= 0.25) continue;
        throw new Error(
          o.levelName === levelName
            ? `level "${levelName}" has fiducial "${name}" twice, ${d.toFixed(2)} m apart; keep one`
            : `levels "${o.levelName}" and "${levelName}" are not in one frame (fiducial "${name}" is ${d.toFixed(2)} m apart); align them first`,
        );
      }
      seen.set(name, [...before, { levelName, x, y }]);
      own.add(name);
    }
    namesOn.set(levelName, own);
  }
  // Levels linked to the reference level through shared fiducials, directly or
  // through other levels, are checked against it; warn about the rest.
  const linked = new Set([refName]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [levelName, own] of namesOn) {
      if (linked.has(levelName)) continue;
      if ([...own].some((name) => seen.get(name).some((o) => linked.has(o.levelName)))) {
        linked.add(levelName);
        grew = true;
      }
    }
  }
  for (const [levelName, own] of namesOn) {
    if (own.size > 0 && !linked.has(levelName)) {
      warnings.push(`level "${levelName}" has fiducials but none link it to reference level "${refName}"; check it lines up`);
    }
  }
}

// cartesian_meters: already meters, y up. reference_image: pixels with y down,
// scaled by the level's measurements (meters per pixel). Not rounded.
function levelTransform(levelName, level, coords) {
  if (coords === 'cartesian_meters') return ([x, y]) => [x, y];
  if (coords !== 'reference_image') throw new Error(`coordinate_system "${coords}" is not supported`);
  const vertices = (level.vertices ?? []).map(readVertex);
  const ratios = (level.measurements ?? [])
    .map(([a, b, params]) => {
      const [p, q] = [vertices[a], vertices[b]];
      const pixels = p && q ? Math.hypot(p.x - q.x, p.y - q.y) : 0;
      const meters = Number(param(params, 'distance'));
      return pixels > 0 && meters > 0 ? meters / pixels : null;
    })
    .filter((r) => r !== null);
  if (ratios.length === 0) throw new Error(`level "${levelName}" has no measurements, so its scale is unknown`);
  const scale = ratios.reduce((s, r) => s + r, 0) / ratios.length;
  return ([x, y]) => [x * scale, -y * scale];
}

function slug(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}
