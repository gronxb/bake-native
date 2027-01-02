// abab.mjs <main> <new> <rounds>: wall time of `bake build -t ios`, in the order main, new, new, main
import { spawnSync, execFileSync } from 'node:child_process'; import { dirname, join } from 'node:path'; import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir, cpus } from 'node:os';
const [main, now, rounds] = process.argv.slice(2), here = import.meta.dirname, trees = { main, now }, routes = { main: join(dirname(main), 'routes-a'), now: join(dirname(main), 'routes-b') };
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }, pc = (a, b) => ((b / a - 1) * 100).toFixed(1) + ' %';
for (const k of ['main', 'now']) execFileSync(process.execPath, [join(here, 'app.mjs'), trees[k], routes[k], '100']);
console.log(cpus()[0].model, cpus().length);
const apps = { tabs: 'examples/tabs/react', showcase: 'examples/showcase/react', shadcn: 'examples/shadcn', 'routes 100': null };
for (const [name, folder] of Object.entries(apps)) for (const command of ['build', 'check']) {
  const run = (k) => { const out = mkdtempSync(join(tmpdir(), 'out-')), t = performance.now();
    const r = spawnSync(process.execPath, [join(trees[k], 'packages/cli/dist/bake.js'), command, '--target', 'ios', ...(command === 'build' ? ['--out', out] : [])], { cwd: folder ? join(trees[k], folder) : routes[k], encoding: 'utf8', env: { ...process.env, BAKE_CSS_LINT: join(trees[k], 'lint-probe') } });
    const s = (performance.now() - t) / 1000; rmSync(out, { recursive: true, force: true }); if (r.status) throw new Error(`${name} ${k} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`); return s; };
  try { run('main'); run('now'); } catch (e) { console.log(name, command, 'DOES NOT PASS', e.message); process.exitCode = 1; continue; }
  const a = [], b = [], c = [], d = [];
  for (let i = 0; i < +rounds; i++) { a.push(run('main')); b.push(run('now')); c.push(run('now')); d.push(run('main')); }
  const all = [...a, ...d], news = [...b, ...c], f = (x) => x.toFixed(2);
  console.log(`${name} | ${command} | main ${f(median(all))} s | new ${f(median(news))} s | change ${pc(median(all), median(news))} (${f(median(news) - median(all))} s) | main 1st ${f(median(a))}, main 2nd ${f(median(d))}: ${pc(median(a), median(d))} | rounds ${a.map((x, i) => pc(x + d[i], b[i] + c[i])).join(' ')}`);
}
