import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';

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

  const floors = new Set(doc.floors.map((f) => f.id));
  const places = new Map(doc.places.map((p) => [p.id, p]));
  const aligned = new Set(doc.alignments.map((a) => a.robot));

  doc.places.forEach((p, i) => {
    if (!floors.has(p.floor)) err(`/places/${i}/floor`, `unknown floor "${p.floor}"`);
  });

  doc.portals.forEach((p, i) => {
    p.floors.forEach((f, j) => {
      if (!floors.has(f)) err(`/portals/${i}/floors/${j}`, `unknown floor "${f}"`);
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
      else if (r.kind === 'no_go' && !place.polygon) {
        warnings.push({ path: `/rules/${i}/places/${j}`, message: `no_go place "${id}" has a point, not a polygon` });
      }
    });
    if (r.hours && !doc.building.timezone) {
      err(`/rules/${i}/hours`, 'rules with hours need building.timezone');
    }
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
