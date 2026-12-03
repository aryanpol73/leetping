import { readFile, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

const files = ['manifest.json', 'bridge.js', 'sync.js'];
const entries = await Promise.all(files.map(async (name) => [
  `leetping-solve-sync/${name}`,
  await readFile(new URL(`../browser-extension/${name}`, import.meta.url)),
]));
const archive = zipSync(Object.fromEntries(entries));
await writeFile(new URL('../dist/leetping-solve-sync.zip', import.meta.url), archive);
