// Convert an Open-RMF traffic editor .building.yaml into a building-map document.
// Mapping: levels -> floors, named vertices -> places (points), doors -> door
// portals, lifts -> elevator portals. Walls, lanes, floor polygons and crowd
// settings stay in the Open-RMF file; they belong to navigation, not here.

import { parseYaml } from './yaml.js';

export function fromRmf(yamlText, { fallbackName = 'building' } = {}) {
  const src = parseYaml(yamlText);
  if (!isMap(src) || !isMap(src.levels)) throw new Error('not an Open-RMF building file: no "levels" map');
  const warnings = [];
  const taken = new Set();
  const uniq = (text, fallback) => {
    const base = slug(text) || fallback;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };

  const name = String(src.name ?? fallbackName);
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
  const levels = Object.entries(src.levels)
    .map(([levelName, level], order) => ({ levelName, level: level ?? {}, order }))
    .sort((a, b) => (num(a.level.elevation) - num(b.level.elevation)) || a.order - b.order);

  const floorOf = new Map();
  for (const { levelName, level } of levels) {
    const id = uniq(levelName, 'floor');
    const toMeters = levelTransform(levelName, level, coords);
    floorOf.set(levelName, { id, toMeters });
    const floor = { id, name: levelName };
    if (typeof level.elevation === 'number') floor.elevation_m = level.elevation;
    doc.floors.push(floor);
  }

  for (const { levelName, level } of levels) {
    const { id: floor, toMeters } = floorOf.get(levelName);
    const vertices = (level.vertices ?? []).map(readVertex);

    for (const v of vertices) {
      if (!v.name) continue;
      doc.places.push({
        id: uniq(`${floor}-${v.name}`, `${floor}-place`),
        floor,
        name: v.name,
        kind: param(v.params, 'is_charger') === true ? 'charger' : 'stop',
        point: toMeters([v.x, v.y]),
      });
    }

    (level.doors ?? []).forEach((door, i) => {
      const [a, b] = [vertices[door[0]], vertices[door[1]]];
      if (!a || !b) throw new Error(`level "${levelName}" door ${i + 1} points at a missing vertex`);
      const doorName = String(param(door[2], 'name') ?? '').trim() || `${levelName} door ${i + 1}`;
      doc.portals.push({
        id: uniq(doorName, 'door'),
        kind: 'door',
        name: doorName,
        floors: [floor],
        point: toMeters([(a.x + b.x) / 2, (a.y + b.y) / 2]),
        robots: 'all',
      });
    });
  }

  for (const [liftName, liftOrNull] of Object.entries(src.lifts ?? {})) {
    const lift = liftOrNull ?? {};
    const served = Object.keys(lift.level_doors ?? {});
    for (const l of served) if (!floorOf.has(l)) throw new Error(`lift "${liftName}" serves unknown level "${l}"`);
    const floors = levels.filter((l) => served.length === 0 || served.includes(l.levelName));
    if (floors.length < 2) {
      warnings.push(`lift "${liftName}" serves fewer than 2 levels; skipped`);
      continue;
    }
    const ref = floorOf.get(lift.reference_floor_name) ?? floorOf.get(floors[0].levelName);
    const portal = {
      id: uniq(liftName, 'lift'),
      kind: 'elevator',
      name: liftName,
      floors: floors.map((l) => floorOf.get(l.levelName).id),
    };
    if (typeof lift.x === 'number' && typeof lift.y === 'number') portal.point = ref.toMeters([lift.x, lift.y]);
    portal.robots = 'all';
    doc.portals.push(portal);
  }

  return { doc, warnings };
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

// cartesian_meters: already meters, y up. reference_image: pixels with y down,
// scaled by the level's measurements (meters per pixel).
function levelTransform(levelName, level, coords) {
  if (coords === 'cartesian_meters') return ([x, y]) => [round(x), round(y)];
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
  return ([x, y]) => [round(x * scale), round(-y * scale)];
}

function slug(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}
