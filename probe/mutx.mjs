// Each wrong change, seen by the three tests of one title. OLD and NEW: the two test files.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const D = 'tests/e2e/parity5/', [part, parts] = process.env.PART.split('/').map(Number);
const src = readFileSync(process.env.LIST, 'utf8').split("const [part, parts]")[0].replace(/^import .*$/gm, '').replace("const D = 'tests/e2e/parity5/',", 'const ');
const list = new Function(src + '\nreturn [...W, ...C];')();
const run = (f) => { writeFileSync(D + 'web.test.ts', readFileSync(f)); const o = spawnSync('pnpm', ['exec', 'vitest', 'run', D + 'web.test.ts', '-t', 'between two other boxes', '--reporter=verbose'], { encoding: 'utf8' }).stdout.replace(/\x1b\[[0-9;]*m/g, ''); return [1, 2, 3].map((s) => (new RegExp(`✓.*at ${s} x`).test(o) ? '.' : new RegExp(`×.*at ${s} x`).test(o) ? 'X' : '?')).join(''); };
if (!part) console.log('CLEAN old', run(process.env.OLD), 'new', run(process.env.NEW));
for (const [i, [file, name, a, b]] of list.entries()) {
  if (i % parts !== part) continue;
  const was = readFileSync(D + file, 'utf8');
  if (was.split(a).length !== 2) { console.log('MUT', file, name, 'NOT APPLIED'); continue; }
  try { writeFileSync(D + file, was.replace(a, () => b)); console.log('MUT', file, name, 'old', run(process.env.OLD), 'new', run(process.env.NEW)); } finally { writeFileSync(D + file, was); }
}
