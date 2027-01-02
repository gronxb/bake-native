import { spawnSync } from 'node:child_process'; import { readFileSync, rmSync, existsSync } from 'node:fs'; import { cpus } from 'node:os';
const [A, B, T] = process.argv.slice(2), dirs = { A, B }, name = 'React resolves native namespace exports and takes third-party members';
console.log(cpus()[0].model, cpus().length);
function run(k, what) {
  const count = what === 'count'; const out = `${T}/r.json`, lines = `${T}/lines`; rmSync(out, { force: true }); rmSync(lines, { force: true });
  const r = spawnSync('pnpm', ['exec', 'vitest', 'run', 'tests/fail-closed/renderer-rules.test.ts', '-t', name, '--reporter', 'json', '--outputFile', out], { cwd: dirs[k], encoding: 'utf8', env: { ...process.env, ...(count && { PROBE_OUT: lines, NODE_OPTIONS: `--import ${T}/count.mjs` }) } });
  if (!existsSync(out)) { console.log('NO RESULT', k, r.stdout.slice(-2000), r.stderr.slice(-2000)); process.exitCode = 1; return 0; }
  const ran = JSON.parse(readFileSync(out, 'utf8')).testResults.flatMap((f) => f.assertionResults).filter((a) => a.status === 'passed' || a.status === 'failed');
  console.log('RUN', what, k, ran.map((a) => `${a.status} ${(a.duration / 1000).toFixed(2)} s ${a.failureMessages?.join(' ').slice(0, 200) ?? ''}`).join(' ; '), `(${ran.length} test)`);
  if (count && existsSync(lines)) console.log(readFileSync(lines, 'utf8').trim().split('\n').map((l, i) => `  ${k} build ${i + 1}: ${l}`).join('\n'));
  return ran[0]?.duration ?? 0;
}
run('A', 'warm-up'); run('B', 'warm-up');
const t = { A: [], B: [] }; for (const k of 'ABBAABBA') t[k].push(run(k, 'timed'));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
console.log(`MEDIAN A ${(med(t.A) / 1000).toFixed(2)} s, B ${(med(t.B) / 1000).toFixed(2)} s, B/A ${(med(t.B) / med(t.A)).toFixed(3)}`);
for (const k of 'ABBA') run(k, 'count');
