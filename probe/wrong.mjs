// wrong.mjs <bake-core folder> <logs> <folder with right-*.txt> <seconds>: changes one thing, runs the tests, and compares the state sequences.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import list from './wrong.list.mjs';
const [core, logs, right, seconds] = process.argv.slice(2), dry = seconds === 'dry', start = Date.now();
let noticed = 0, all = 0;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number); let index = -1;
for (const [name, file, from, to, nth = 1] of list) {
  if (++index % shards !== shard) continue;
  const path = `${core}/src/doc/${file}`, old = readFileSync(path, 'utf8'); const parts = old.split(from);
  if (parts.length < nth + 1 || (parts.length !== 2 && list.every((m) => m[0] !== name || m[4] === undefined))) { console.log(`MUTANT ${name}: DOES NOT APPLY (${parts.length - 1} places)`); continue; }
  if (dry) { all++; continue; }
  if (Date.now() - start > seconds * 1000) { console.log(`MUTANT ${name}: not run, no time`); continue; }
  writeFileSync(path, parts.slice(0, nth).join(from) + to + parts.slice(nth).join(from));
  const cargo = (args) => spawnSync('cargo', args, { cwd: core, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 900000 });
  const t = Date.now(), build = cargo(['test', '--locked', '-p', 'bake-core', '--features', 'url-ffi', '--lib', '--test', 'text_sent_once', '--test', 'text_follows_its_box', '--test', 'container_parts', '--test', 'container_rooms', '--test', 'rv_seq', '--test', 'rv_survive', '--no-run']);
  if (build.status) { console.log(`MUTANT ${name}: DOES NOT COMPILE ${(build.stderr.match(/^error.*$/m) ?? [''])[0]}`); writeFileSync(path, old); continue; }
  const exe = (n) => build.stderr.match(new RegExp(`\\((\\S*/${n}-[0-9a-f]+)\\)`))[1], abs = (n) => (exe(n).startsWith('/') ? exe(n) : `${execFileSync('git', ['-C', core, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()}/native/rust/${exe(n)}`);
  const run = (n) => { const r = spawnSync(abs(n), [], { cwd: core, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 400000 }); return [...(r.stdout ?? '').matchAll(/^test (\S+) \.\.\. FAILED/gm)].map((m) => m[1]); };
  const own = [...run('text_sent_once'), ...run('text_follows_its_box'), ...run('container_parts'), ...run('container_rooms')], lib = run('bake_core'), failed = [...own, ...lib.map((x) => `lib ${x}`)];
  let other = '';
  {
    const seen = [];
    for (const [k, fromSeed, n] of [['hand', 1000000, 9000], ['random', 0, 700]]) {
      spawnSync(abs('rv_seq'), ['--exact', 'rv_seq'], { cwd: core, timeout: 400000, env: { ...process.env, RV_MODE: 'file', RV_FROM: `${fromSeed}`, RV_SEEDS: `${n}`, RV_OUT: `${logs}/m.txt` } });
      const a = readFileSync(`${right}/right-${k}.txt`, 'utf8').split('\n'), b = readFileSync(`${logs}/m.txt`, 'utf8').split('\n');
      let more = 0, sends = 0, first = '';
      a.forEach((l, i) => { if (!l || l === b[i]) return; const x = l.split('|').slice(1), y = (b[i] ?? '').split('|').slice(1); const bad = y.some((s, j) => { const p = new Map((x[j] ?? '').split(',')[5]?.split(' ').filter(Boolean).map((v) => v.split(':')) ?? []); return (s.split(',')[5] ?? '').split(' ').filter(Boolean).some((v) => { const [q, bits] = v.split(':'); return +bits & ~(p.get(q) ?? 0); }); }); if (bad) { more++; first ||= `${l.slice(0, l.indexOf('|'))}`; } else if (y.some((s, j) => +s.split(',')[0] !== +(x[j] ?? '').split(',')[0])) { sends++; } });
      seen.push(`${k}: ${more} seeds wrong${first ? ` (first ${first})` : ''}, ${sends} only another number of sends`);
    }
    const s = spawnSync(abs('rv_survive'), ['--nocapture'], { cwd: core, encoding: 'utf8', timeout: 400000 }).stdout ?? ''; writeFileSync(`${logs}/logs/survive-${index}.txt`, `${name}\n${s}`); seen.push((s.match(/SURVIVE-TOTAL.*/) ?? ['survive: nothing'])[0]);
    other = seen.join('; ');
  }
  all++; noticed += failed.length > 0;
  console.log(`MUTANT ${name}: ${failed.length ? `NOTICED by ${own.length} of the four new files, ${lib.length} of the lib: ${failed.slice(0, 3).join(', ')}` : 'NOT NOTICED'} | ${other} | ${Math.round((Date.now() - t) / 1000)} s`);
  writeFileSync(path, old);
}
console.log(`MUTANTS ${noticed} of ${all} noticed, list of ${list.length}`);
