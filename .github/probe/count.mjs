// Loaded into each process. For the `bake` process: one line with its time, its reads and its programs.
import fs from 'node:fs'; import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; import { isMainThread } from 'node:worker_threads';
if (isMainThread && /dist\/bake\.js$/.test(process.argv[1] ?? '') && process.env.PROBE_OUT) {
  const n = { reads: 0, stats: 0, programs: 0 }, files = new Map(), t = performance.now(), cpu = process.cpuUsage();
  const wrap = (o, k, c, f) => { const old = o[k]; if (!old) return; const g = function (...a) { n[c]++; if (f) { const p = String(a[0]); files.set(p, (files.get(p) ?? 0) + 1); } return old.apply(this, a); }; Object.assign(g, old); o[k] = g; };
  wrap(fs, 'readFileSync', 'reads', true); wrap(fs, 'readFile', 'reads', true); wrap(fs.promises, 'readFile', 'reads', true);
  for (const k of ['statSync', 'existsSync', 'realpathSync', 'lstatSync', 'readdirSync']) wrap(fs, k, 'stats');
  for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) wrap(cp, k, 'programs');
  syncBuiltinESMExports();
  process.on('exit', (code) => { const c = process.cpuUsage(cpu);
    fs.appendFileSync(process.env.PROBE_OUT, `exit ${code} | ${Math.round(performance.now() - t)} ms | cpu ${Math.round((c.user + c.system) / 1000)} ms | reads ${n.reads} of ${files.size} files | stats ${n.stats} | programs ${n.programs}\n`); });
}
