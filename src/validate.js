import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { nameKey, isBlank } from './names.js';

export const schema = JSON.parse(
  readFileSync(new URL('../schema/building-map-0.1.schema.json', import.meta.url), 'utf8'),
);

let compiled;
function schemaCheck() {
  compiled ??= new Ajv2020({ allErrors: true, strict: true, strictRequired: false }).compile(schema);
  return compiled;
}

// Validate a parsed building-map document.
// Returns { valid, errors, warnings }; each item is { path, message } with a JSON Pointer path.
export function validate(doc) {
  const check = schemaCheck();
  if (!check(doc)) {
    const errors = check.errors
      // if/oneOf wrappers repeat what the branch errors already say, except when
      // more than one oneOf branch passed (a place with both point and polygon).
      .filter((e) => e.keyword !== 'if' && !(e.keyword === 'oneOf' && e.params.passingSchemas === null))
      .map((e) => ({ path: e.instancePath || '/', message: schemaMessage(e) }));
    return { valid: false, errors: dedupe(errors), warnings: [] };
  }
  const { errors, warnings } = crossCheck(doc);
  return { valid: errors.length === 0, errors, warnings };
}

function schemaMessage(e) {
  if (e.keyword === 'additionalProperties') return `unknown field "${e.params.additionalProperty}"`;
  if (e.keyword === 'required') return `missing field "${e.params.missingProperty}"`;
  if (e.keyword === 'false schema') return 'only closed rules may have hours';
  if (e.keyword === 'oneOf') return 'give either point or polygon, not both';
  if (e.keyword === 'pattern' && e.params.pattern === schema.$defs.name.pattern) return 'must not be blank';
  if (e.keyword === 'enum') return `${e.message}: ${e.params.allowedValues.join(', ')}`;
  return e.message;
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((e) => {
    const key = `${e.path} ${e.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Checks JSON Schema cannot express: references between parts of the file.
function crossCheck(doc) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });

  const ids = new Map();
  for (const section of ['floors', 'places', 'portals', 'rules']) {
    doc[section].forEach((item, i) => {
      const path = `/${section}/${i}/id`;
      if (ids.has(item.id)) err(path, `id "${item.id}" is already used at ${ids.get(item.id)}`);
      else ids.set(item.id, path);
    });
  }

  const floors = new Map(doc.floors.map((f, i) => [f.id, i]));
  const places = new Map(doc.places.map((p) => [p.id, p]));
  const aligned = new Set(doc.alignments.map((a) => a.robot));

  if (isBlank(doc.building.name)) err('/building/name', 'must not be blank');
  if (doc.building.timezone && !knownTimeZone(doc.building.timezone)) {
    err('/building/timezone', `unknown time zone "${doc.building.timezone}"`);
  }

  // A name or alias points at one thing: unique among floors, among portals,
  // and among the places on one floor.
  const names = new Map();
  const claimNames = (scope, item, path, what) => {
    [item.name, ...(item.aliases ?? [])].forEach((text, k) => {
      const key = `${scope}\n${nameKey(text)}`;
      const at = k === 0 ? `${path}/name` : `${path}/aliases/${k - 1}`;
      if (isBlank(text)) err(at, 'must not be blank');
      else if (names.has(key)) err(at, `name "${text}" is already used by ${names.get(key)}`);
      else names.set(key, what);
    });
  };

  let lowest = -Infinity;
  doc.floors.forEach((f, i) => {
    claimNames('floor', f, `/floors/${i}`, `floor "${f.id}"`);
    if (typeof f.elevation_m !== 'number') return;
    if (f.elevation_m < lowest) err(`/floors/${i}/elevation_m`, 'floors must be listed lowest first');
    lowest = f.elevation_m;
  });

  doc.places.forEach((p, i) => {
    if (!floors.has(p.floor)) err(`/places/${i}/floor`, `unknown floor "${p.floor}"`);
    claimNames(`place:${p.floor}`, p, `/places/${i}`, `place "${p.id}"`);
    if (p.polygon) {
      const problem = polygonProblem(p.polygon);
      if (problem) err(`/places/${i}/polygon`, problem);
    }
  });

  doc.portals.forEach((p, i) => {
    claimNames('portal', p, `/portals/${i}`, `portal "${p.id}"`);
    p.floors.forEach((f, j) => {
      if (!floors.has(f)) err(`/portals/${i}/floors/${j}`, `unknown floor "${f}"`);
      else if (j > 0 && floors.get(f) < floors.get(p.floors[j - 1])) {
        err(`/portals/${i}/floors/${j}`, 'portal floors must be listed lowest first');
      }
    });
    if (Array.isArray(p.robots)) {
      p.robots.forEach((r, j) => {
        if (!aligned.has(r)) {
          warnings.push({ path: `/portals/${i}/robots/${j}`, message: `robot "${r}" has no alignment in this file` });
        }
      });
    }
  });

  doc.rules.forEach((r, i) => {
    r.places.forEach((id, j) => {
      const place = places.get(id);
      if (!place) err(`/rules/${i}/places/${j}`, `unknown place "${id}"`);
      // A point has no area to keep robots or cameras out of.
      else if ((r.kind === 'no_go' || r.kind === 'private') && !place.polygon) {
        err(`/rules/${i}/places/${j}`, `${r.kind} needs an area: place "${id}" has a point, not a polygon`);
      }
    });
    if (r.hours && !doc.building.timezone) {
      err(`/rules/${i}/hours`, 'rules with hours need building.timezone');
    }
    (r.hours ?? []).forEach((h, k) => {
      if (h.from === h.to) err(`/rules/${i}/hours/${k}`, 'from and to are the same; use "00:00" to "24:00" for a whole day');
    });
  });

  const pairs = new Map();
  doc.alignments.forEach((a, i) => {
    if (!floors.has(a.floor)) err(`/alignments/${i}/floor`, `unknown floor "${a.floor}"`);
    const key = JSON.stringify([a.robot, a.floor, a.map ?? null]);
    if (pairs.has(key)) {
      err(`/alignments/${i}`, `duplicate alignment for robot "${a.robot}" on floor "${a.floor}" (see ${pairs.get(key)})`);
    } else pairs.set(key, `/alignments/${i}`);
  });

  return { errors, warnings };
}

// Smallest area, in square meters, a polygon must enclose (documented in the README).
const MIN_AREA_M2 = 1e-6;
const MAX_COORD_M = 1e100;

// A polygon must be a simple ring: each corner listed once, edges that meet
// only at shared corners, and an area inside. Returns why not, or null.
function polygonProblem(points) {
  const n = points.length;
  // Larger values overflow the products below to Infinity.
  if (points.some(([x, y]) => Math.abs(x) > MAX_COORD_M || Math.abs(y) > MAX_COORD_M)) {
    return `polygon coordinates are too large to check (over ${MAX_COORD_M} m)`;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (points[i][0] === points[j][0] && points[i][1] === points[j][1]) {
        return `corner ${j} repeats corner ${i}; list each corner once and do not repeat the first`;
      }
    }
  }
  if (points.every((q) => cross(points[0], points[1], q) === 0)) return 'polygon has no area: its corners are in one line';
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const [a, b, c, d] = [points[i], points[(i + 1) % n], points[j], points[(j + 1) % n]];
      let bad;
      if (j === i + 1) bad = foldsBack(a, b, d);
      else if (i === 0 && j === n - 1) bad = foldsBack(b, a, c);
      else bad = segmentsMeet(a, b, c, d);
      if (bad) return `polygon outline crosses or touches itself (edges ${i} and ${j}); it must be a simple ring`;
    }
  }
  // Shoelace sum relative to the first corner, so a small room far from the
  // origin does not lose its area to rounding.
  let twice = 0;
  for (let i = 1; i < n - 1; i++) twice += cross(points[0], points[i], points[i + 1]);
  if (Math.abs(twice) / 2 < MIN_AREA_M2) return 'polygon has no area';
  return null;
}

// > 0 when o -> a -> b turns left, < 0 right, 0 in one line.
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const within = (p, q, r) =>
  Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);

// Edges a-shared and shared-c run back over each other.
function foldsBack(a, shared, c) {
  if (cross(shared, a, c) !== 0) return false;
  return (a[0] - shared[0]) * (c[0] - shared[0]) + (a[1] - shared[1]) * (c[1] - shared[1]) > 0;
}

// Segments p1-p2 and q1-q2 share any point, touching included.
function segmentsMeet(p1, p2, q1, q2) {
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (
    (d1 === 0 && within(q1, q2, p1)) ||
    (d2 === 0 && within(q1, q2, p2)) ||
    (d3 === 0 && within(p1, p2, q1)) ||
    (d4 === 0 && within(p1, p2, q2))
  );
}

function knownTimeZone(timeZone) {
  try {
    // The runtime also takes offsets like "+07:00"; only names count.
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
    return !/^[+-]/.test(resolved);
  } catch {
    return false;
  }
}
