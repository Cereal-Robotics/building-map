import { readFileSync } from 'node:fs';

export const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
export const readJson = (path) => JSON.parse(read(path));
