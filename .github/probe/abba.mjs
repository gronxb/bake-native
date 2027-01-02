// abba.mjs <parent> <new> <pairs>: wall time of `bake check` in both trees, in turn
import { spawnSync, execFileSync } from 'node:child_process'; import { dirname, join } from 'node:path'; import { rmSync } from 'node:fs';
const [parent, now, pairs] = process.argv.slice(2), here = import.meta.dirname, trees = { parent, now };
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
for (const d of Object.values(trees)) { const r = join(dirname(d), `routes-${d === parent ? 'a' : 'b'}`); rmSync(r, { recursive: true, force: true }); execFileSync(process.execPath, [join(here, 'app.mjs'), d, r, '100']); }
const apps = { shadcn: ['ios,mac,android,windows', (d) => join(d, 'examples/shadcn')], 'routes 100': ['ios,android', (d) => join(dirname(d), `routes-${d === parent ? 'a' : 'b'}`)], tabs: ['ios,android', (d) => join(d, 'examples/tabs/react')] };
for (const [name, [target, folder]] of Object.entries(apps)) {
  const times = { parent: [], now: [] };
  const run = (key, keep) => { const d = trees[key], t = performance.now(); const r = spawnSync(process.execPath, [join(d, 'packages/cli/dist/bake.js'), 'check', '--target', target], { cwd: folder(d), encoding: 'utf8', env: { ...process.env, BAKE_CSS_LINT: join(d, 'lint-probe') } }); const s = (performance.now() - t) / 1000; if (r.status) { console.log(name, key, r.stdout.slice(-1500), r.stderr.slice(-1500)); process.exit(1); } if (keep) times[key].push(s); };
  run('parent'); run('now');
  for (let i = 0; i < +pairs; i++) for (const key of i % 2 ? ['now', 'parent'] : ['parent', 'now']) run(key, true);
  const ratio = times.now.map((t, i) => t / times.parent[i]);
  console.log(name, 'parent', median(times.parent).toFixed(2), 'new', median(times.now).toFixed(2), 's; median of the pairs', ((median(ratio) - 1) * 100).toFixed(1), '%; all', ratio.map((r) => ((r - 1) * 100).toFixed(1)).join(' '));
}
