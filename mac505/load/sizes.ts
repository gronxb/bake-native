import { readdirSync, readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { join } from 'node:path';
const dir = process.argv[2];
for (const f of readdirSync(dir).filter((f) => f.endsWith('.so'))) {
  const b = readFileSync(join(dir, f));
  console.log(f.padEnd(28), String(b.length).padStart(9), 'bytes', String(deflateRawSync(b, { level: 9 }).length).padStart(9), 'compressed');
}
