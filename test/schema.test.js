import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readJson } from './helpers.js';

const schema = readJson('schema/building-map-0.1.schema.json');

test('schema is valid JSON Schema draft 2020-12 and compiles in strict mode', () => {
  const ajv = new Ajv2020({ strict: true, strictRequired: false });
  assert.equal(ajv.validateSchema(schema), true, JSON.stringify(ajv.errors));
  assert.equal(typeof ajv.compile(schema), 'function');
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
});

test('every field in the schema has a description', () => {
  const missing = [];
  // Every entry under "properties" needs a description, except in if/then/else
  // conditions, which only narrow fields described elsewhere.
  const walk = (node, path, inCondition) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, sub] of Object.entries(node)) {
      const cond = inCondition || ['if', 'then', 'else'].includes(key);
      if (key === 'properties' && !cond) {
        for (const [name, field] of Object.entries(sub)) if (!field.description) missing.push(`${path}/properties/${name}`);
      }
      walk(sub, `${path}/${key}`, cond);
    }
  };
  walk(schema, '#', false);
  for (const [name, def] of Object.entries(schema.$defs)) {
    if (!def.description) missing.push(`#/$defs/${name}`);
  }
  assert.deepEqual(missing, []);
});
