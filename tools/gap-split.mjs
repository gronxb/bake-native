// node tools/gap-split.mjs <file>: puts each gap of the newest gap check in, one at a time, and runs the ordinary tests. Temporary.
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const f = process.argv[2], p = `packages/core/src/${f}.js`, o = fs.readFileSync(p, 'utf8');
const log = fs.readFileSync('gaps.log', 'utf8');
const want = new Map([...log.matchAll(/gap (\S+) L(\d+) \S+:(M\d+) /g)].map((m) => [m[3], m[1]]));
if (!want.size) { console.log('SPLIT no gap any more'); process.exit(0); }
const dir = log.match(/report (\S+)\/summary\.md/)[1];
const gaps = new Map();
for (const l of fs.readFileSync(join(dir, 'results.jsonl'), 'utf8').split('\n')) {
  let j; try { j = JSON.parse(l); } catch { continue; }
  const m = 'M' + j.number;
  if (want.has(m) && !gaps.has(m) && j.position !== undefined) gaps.set(m, j);
}
console.log('SPLIT', want.size, 'gaps,', gaps.size, 'with a place');
if (want.size !== gaps.size) process.exit(2);
const L = 'tests/e2e/layers-web/';
const stages = [[L + 'tab-core.test.ts'], [L + 'modal-tab.test.ts'], ['tests/e2e/layers-web', 'tests/e2e/element-api', 'tests/e2e/list-order', '--exclude', '**/tab-core.test.ts', '--exclude', '**/modal-tab.test.ts']];
const run = () => {
  for (const s of stages) {
    const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--bail', '1', ...s], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const t = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
    if (r.status !== 0) return `RED ${t.match(/Tests .*/)?.[0] ?? 'NO TESTS'} | ${t.match(/FAIL +(.*)/)?.[1] ?? ''} | ${t.match(/^\w*Error: .*/m)?.[0]?.slice(0, 120) ?? ''}`;
  }
  return 'NOTHING';
};
const base = run();
console.log('SPLIT unchanged', base);
if (base !== 'NOTHING') process.exit(1);
for (const [m, g] of gaps) {
  let at = g.position;
  if (!o.startsWith(g.original, at)) at = o.indexOf(g.original, at);
  if (at < 0) throw Error('place ' + m);
  let rep = g.replacement;
  if (g.original === '?.' && /[[(]/.test(o[at + 2])) rep = '';
  fs.writeFileSync(p, o.slice(0, at) + rep + o.slice(at + g.original.length));
  const r = run();
  fs.writeFileSync(p, o);
  console.log('SPLIT', m, 'L' + g.line, want.get(m), JSON.stringify(g.original.slice(0, 60)), '->', JSON.stringify(rep.slice(0, 30)), r);
}
console.log('SPLIT done');
