import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

test('package-lock.json declares the same Node versions as package.json', () => {
  assert.deepEqual(readJson('package-lock.json').packages[''].engines, readJson('package.json').engines);
});
