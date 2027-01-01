// Every tracked path alone through `plan`, against a rule of my own and against the compiler's list of files.
import { execFileSync } from 'node:child_process';
import { realpathSync, readFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
const [, , repo, side] = process.argv;
const { plan, STAGES } = await import(pathToFileURL(join(repo!, 'tools/check-plan.ts')).href);
const git = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
const files = git.split('\n').filter(Boolean);
const starts = (f: string, o = {}) => plan([f], o).run.includes('typecheck');
const issue = (f: string) => /\.(ts|tsx|js)$/.test(f) || /^tsconfig.*\.json$/.test(f.split('/').at(-1)!) || f === 'pnpm-lock.yaml';
const text = (f: string) => /\.(md|mdx)$/.test(f);
let bad = 0;
const must = (name: string, list: string[], value: boolean) => {
  const wrong = list.filter((f) => [{}, { quick: true }, { cargo: false }].some((o) => starts(f, o) !== value));
  console.log(`CHOICE ${side} ${name}: ${list.length} paths, expected ${value ? 'chosen' : 'not chosen'}, wrong ${wrong.length} ${wrong.slice(0, 5)}`);
  bad += wrong.length + (list.length ? 0 : 1);
};
console.log(`${side}: ${files.length} tracked paths, stage ${STAGES.some((s: any) => s.id === 'typecheck')}`);
if (side === 'parent') must('every path', files, false);
else {
  for (const e of ['ts', 'tsx', 'js']) must('.' + e, files.filter((f) => f.endsWith('.' + e)), true);
  must('tsconfig*.json', files.filter((f) => /(^|\/)tsconfig[^/]*\.json$/.test(f)), true);
  must('package.json', files.filter((f) => /(^|\/)package\.json$/.test(f)), true);
  must('lockfile', ['pnpm-lock.yaml'], true);
  // Text that is not one of the paths for which everything runs.
  must('docs text', files.filter((f) => text(f) && !plan([f]).full), false);
  console.log('text paths for which every stage runs:', files.filter((f) => text(f) && plan([f]).full).length);
  const tsc = join(repo!, 'node_modules/typescript/bin/tsc');
  const scripts = files.filter((f) => /(^|\/)package\.json$/.test(f) && JSON.parse(readFileSync(join(repo!, f), 'utf8')).scripts?.typecheck);
  console.log('packages with a typecheck script:', scripts.map((f) => dirname(f)).join(' '));
  const read = new Set<string>();
  for (const f of scripts) {
    const cwd = join(repo!, dirname(f));
    const out = execFileSync(process.execPath, [tsc, '--noEmit', '--listFilesOnly'], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean);
    for (const x of out) read.add(relative(realpathSync(repo!), x));
  }
  const tracked = files.filter((f) => read.has(f));
  must('every tracked file that the compiler reads', tracked, true);
  console.log('JSON read by the compiler:', tracked.filter((f) => f.endsWith('.json')).join(' '));
  const ts = files.filter((f) => /\.tsx?$/.test(f));
  const none = ts.filter((f) => !read.has(f));
  const p5 = (l: string[]) => l.filter((f) => f.startsWith('tests/e2e/parity5/')).length;
  console.log(`IN NO PROJECT ${none.length} of ${ts.length} .ts and .tsx files; tests/e2e/parity5: ${p5(none)} of ${p5(ts)}`);
  const other = files.filter((f) => starts(f) && !issue(f) && !/(^|\/)package\.json$/.test(f) && !plan([f]).full);
  console.log('other paths that start it:', other.length, [...new Set(other.map((f) => (f.endsWith('.json') ? f : '.' + f.split('.').at(-1))))].join(' '));
}
process.exit(bad ? 1 : 0);
