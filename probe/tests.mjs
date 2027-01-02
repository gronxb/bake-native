// The new tests on each commit's product files; on the parent the test files of the landed commit are put beside them.
import { rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { LOGS, REPO, SHA, log, phase, sh, win } from './lib.mjs';
const NEW = ['packages/react/compiler/chunk-sources.test.ts', 'packages/react/compiler/output-folder.test.ts'];
const DESK = 'tests/native-programs/desktop-issues.test.ts';
const run = (label, files, more = []) => {
  const out = join(LOGS, label.replace(/[^a-z0-9]+/gi, '-') + '.json'); rmSync(out, { force: true });
  const r = spawnSync('pnpm', ['exec', 'vitest', 'run', ...files, '--reporter=json', '--outputFile=' + out, ...more], { cwd: REPO, encoding: 'utf8', shell: win, maxBuffer: 1 << 28 });
  if (!existsSync(out)) { console.log(label, 'NO RESULT', r.stdout.slice(-2000), r.stderr.slice(-2000)); process.exitCode = 1; return []; }
  const j = JSON.parse(readFileSync(out, 'utf8')); const t = [];
  for (const f of j.testResults) { if (!f.assertionResults.length) { t.push({ name: f.name.split(/[\\/]/).at(-1) + ' (whole file)', status: 'failed', why: f.message?.split('\n')[0] }); } for (const a of f.assertionResults) t.push({ name: a.title, status: a.status, why: a.failureMessages?.[0]?.split('\n').slice(0, 2).join(' ').slice(0, 220) }); }
  const n = (s) => t.filter((x) => x.status === s).length;
  console.log(`== ${label}: passed ${n('passed')}, failed ${n('failed')}, skipped ${t.length - n('passed') - n('failed')}`);
  log({ kind: 'tests', label, t }); return t;
};
const show = (t) => t.filter((x) => ['passed', 'failed'].includes(x.status)).forEach((x) => console.log('  ', x.status, x.name, x.why ?? ''));
phase('head');
show(run('head new', NEW)); run('head compiler folder', ['packages/react/compiler']).filter((x) => x.status === 'failed').forEach((x) => console.log('   FAILED', x.name, x.why));
if (win) show(run('head desktop', [DESK], ['-t', win ? '"a build into c:"' : 'a build into c:']));
if (!win) {
  const S = join(REPO, 'packages/react/compiler/chunk-sources.ts'), C = join(REPO, 'packages/react/compiler/compiler.ts');
  for (const [name, file, from, to] of [
    ['two names: the last one wins', S, 'names.has(key) ? null : slashes(id)', 'slashes(id)'],
    ['names are not compared without case', S, 'slashes(id).toLowerCase()', 'slashes(id)'],
    ['the option is not used', C, 'moduleNames(ids, windows)', 'moduleNames(ids, false)'],
    ['every system is Windows', S, 'if (!windows) return (path) => path;', ''],
    ['names asked from the bundler', C, 'moduleNames(ids, windows)', 'moduleNames(chunks.flatMap((c) => c.moduleIds), windows)'],
    ['the name is kept in lower case', S, 'null : slashes(id)', 'null : key'],
    ['the screen is looked up by the old name', C, 'imports.get(path)', 'imports.get(resolve(dirname(join(options.dir, chunk.fileName)), map.sources[id]).replaceAll("\\\\", "/"))'],
  ]) {
    const was = readFileSync(file, 'utf8'); if (was.split(from).length !== 2) throw new Error('mutation place: ' + name);
    writeFileSync(file, was.replace(from, () => to));
    const t = run('mutation ' + name, NEW); console.log(t.some((x) => x.status === 'failed') ? '   CAUGHT by' : '   NOT CAUGHT', t.filter((x) => x.status === 'failed').map((x) => x.name).join(' | '));
    writeFileSync(file, was);
  }
}
phase('parent');
sh('git', ['checkout', SHA.head, '--', ...NEW, DESK], REPO);
show(run('parent new', NEW)); if (win) show(run('parent desktop', [DESK], ['-t', '"a build into c:"']));
sh('git', ['reset', '-q', '--hard'], REPO);
