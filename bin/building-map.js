#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { validate } from '../src/validate.js';

const USAGE = `usage:
  building-map validate <file.json> [more files]`;

function main([command, ...files]) {
  if (command === 'validate' && files.length > 0) return validateFiles(files);
  console.error(USAGE);
  return 2;
}

function validateFiles(files) {
  let failed = 0;
  for (const file of files) {
    let result;
    try {
      result = validate(JSON.parse(readFileSync(file, 'utf8')));
    } catch (e) {
      result = { valid: false, errors: [{ path: '/', message: e.message }], warnings: [] };
    }
    for (const w of result.warnings) console.error(`${file}: warning ${w.path}: ${w.message}`);
    for (const e of result.errors) console.error(`${file}: error ${e.path}: ${e.message}`);
    if (result.valid) console.log(`${file}: ok`);
    else failed++;
  }
  return failed > 0 ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
