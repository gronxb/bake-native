// node tools/mut-1742.mjs <shard> <shards>: makes one wrong change at a time and names the tests that fail. Temporary.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const M = JSON.parse(fs.readFileSync('tools/mut-1742.json', 'utf8'));
const [k, of] = process.argv.slice(2).map(Number);
const run = (...a) => {
  const r = spawnSync('node', ['node_modules/vitest/vitest.mjs', 'run', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const t = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
  return [t.match(/Tests .*/)?.[0] ?? 'NO TESTS', [...new Set([...t.matchAll(/FAIL .*?\.ts > (.*)/g)].map((x) => x[1]))]];
};
const CHECKS = [
  ['tab-core', ['tests/e2e/layers-web/tab-core.test.ts']],
  ['modal-tab', ['tests/e2e/layers-web/modal-tab.test.ts']],
  ['oracle', ['--config', 'vitest.oracle.config.ts', 'packages/core/src/web-roots.oracle.test.ts', 'packages/core/src/overlay.oracle.test.ts']],
];
if (k === 1) for (const [n, a] of CHECKS) console.log('UNCHANGED', n, ...run(...a).map(String));
let green = 0;
for (const [i, n] of Object.keys(M).entries()) {
  if (i % of !== k - 1) continue;
  const [f, a, b] = M[n], p = `packages/core/src/${f}.js`, o = fs.readFileSync(p, 'utf8');
  let m = o.replace(a, () => b);
  if (n === 'T5') m = m.replace('?? focused, e)) return;\n', '?? focused, e)) return;\n    if (!stopped) for (const trap of traps) if (trap(e)) return;\n');
  if (m === o) throw Error(n + ' changes nothing');
  let w = '';
  try {
    fs.writeFileSync(p, m);
    for (const [name, args] of CHECKS) {
      const [count, lines] = run(...args);
      if (lines.length) { w = `RED ${name} ${count}\n    ${lines.join('\n    ')}`; break; }
    }
  } finally { fs.writeFileSync(p, o); }
  if (!w) green++;
  console.log('RESULT', n, w || 'GREEN EVERYWHERE');
}
process.exit(green ? 1 : 0);
