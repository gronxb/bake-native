// mutants.mjs <native/rust>: wrong rules in src/paint_order.rs; which of the 35 tests turn red.
import { execFileSync, spawnSync } from 'node:child_process'; import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const root = process.argv[2], file = `${root}/crates/bake-core/src/paint_order.rs`, src = readFileSync(file, 'utf8'), tests = readFileSync(`${root}/crates/bake-core/tests/paint_order.rs`, 'utf8');
const old = new Set((process.env.OLD ? readFileSync(process.env.OLD, 'utf8') : '').match(/^fn \w+/gm) ?? []);
const M = [
  ['nothing changed', '(z, z == 0 && positioned)', '(z, z == 0 && positioned )'],
  ['a scroll view lets boxes out', '                || n.effective_view_kind() == VIEW_KIND_SCROLL\n', ''],
  ['z-index of a flex item is no layer', '(z, z == 0 && positioned)', '(z, z == 0 && paints_above_flow(&*c))'],
];
for (const [name, a, b] of M) {
  if (src.split(a).length !== 2) { console.log(`MUTANT ${name}: does not apply (${src.split(a).length - 1})`); process.exitCode = 1; continue; }
  if (process.argv[3] === 'check') continue;
  writeFileSync(file, src.replace(a, () => b));
  const run = (args, env = {}) => spawnSync('cargo', ['test', '--locked', '--no-fail-fast', '-p', 'bake-core', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env } });
  const D = process.env.C, q = run(['--test', 'acc_order'], { ACC_IN: `${D}/pages.tsv`, ACC_OUT: `${D}/core.tsv` });
  if (q.status !== 0) { console.log(q.stderr.slice(-1500)); process.exit(1); }
  const r = run(['--lib', ...readdirSync(`${root}/crates/bake-core/tests`).filter((f) => f.endsWith('.rs') && f !== 'acc_order.rs').flatMap((f) => ['--test', f.slice(0, -3)])]);
  if (!/^test result/m.test(r.stdout)) { console.log(r.stderr.slice(-3000)); process.exitCode = 1; }
  const red = [...r.stdout.matchAll(/^test (\S+) \.\.\. FAILED/gm)].map((m) => m[1]), ok = (r.stdout.match(/^test \S+ \.\.\. ok/gm) ?? []).length;
  console.log(`MUTANT ${name}: all tests of bake-core: ${ok} ok, red ${red.length} ${red.join(' ')}`);
  const j = spawnSync('node', [`${process.env.P}/judge.mjs`, D, 'short'], { encoding: 'utf8', env: { ...process.env, DRAWN: '1' } });
  console.log(j.stdout.split('\n').filter((l) => /^RULE/.test(l) && !/"can be|: (E\d|R3)/.test(l) && !/other 0$/.test(l)).join('\n') || 'no sentence of the page is wrong');
}
writeFileSync(file, src);
