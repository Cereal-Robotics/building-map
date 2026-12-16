#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { validate } from '../src/validate.js';
import { fromRmf } from '../src/rmf.js';

const USAGE = `usage:
  building-map validate <file.json> [more files]
  building-map from-rmf <file.building.yaml> > out.json`;

function main([command, ...files]) {
  if (command === 'validate' && files.length > 0) return validateFiles(files);
  if (command === 'from-rmf' && files.length === 1) return convert(files[0]);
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

function convert(file) {
  try {
    const name = basename(file).replace(/\.building\.yaml$|\.ya?ml$/, '');
    const { doc, warnings } = fromRmf(readFileSync(file, 'utf8'), { fallbackName: name });
    for (const w of warnings) console.error(`${file}: warning: ${w}`);
    const result = validate(doc);
    for (const e of result.errors) console.error(`${file}: converted map is invalid at ${e.path}: ${e.message}`);
    if (!result.valid) return 1;
    process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
    return 0;
  } catch (e) {
    console.error(`${file}: ${e.message}`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
