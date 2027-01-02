// Windows: the npm app `plain` for the target windows, with the project path in three spellings. Keeps the files.
// `open`: the parent with the errors of its check left out, so that it builds where it refuses.
import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { APPS, LOGS, WORK, app, bake, cli, flip, low, phase } from './lib.mjs';
const all = {};
for (const name of ['parent', 'open', 'head']) {
  if (name !== 'open') phase(name);
  const R = join(WORK, 'Apps-npm/plain/App'); app(R, APPS.plain, 'npm');
  if (name === 'open') {
    const f = join(R, 'node_modules/@bake-native/react/dist/compiler.js'), s = readFileSync(f, 'utf8'), a = 'for (const view of nativeOnlyOnWeb)';
    if (s.split(a).length !== 2) throw new Error('place of the errors');
    writeFileSync(f, s.replace(a, () => 'result.errors.length = 0;\n' + a));
  }
  for (const [sp, root] of [['disk', R], ['rootDrive', low(R)], ['rootFolder', flip(R)]]) {
    const out = join(R, 'dist');
    const r = await bake(R, 'npm', 'windows', { root, out, realOut: out });
    all[`${name} ${sp}`] = r.files; console.log(name, sp, r.status, r.found?.join(', '), r.files['windows/app.js'] ?? 'no app.js', r.tail.slice(-300));
    if (r.status !== 0) continue;
    const to = join(LOGS, 'order', `${name}-${sp}`); mkdirSync(to, { recursive: true }); cpSync(out, to, { recursive: true });
    const i = spawnSync(process.execPath, [cli(R, 'npm'), 'inspect', 'baked', join(out, 'windows/frame.baked'), '--json'], { encoding: 'utf8', cwd: R });
    writeFileSync(join(to, 'frame.json'), i.stdout); console.log('  inspect', i.status, i.stdout.length, i.stderr.slice(-200));
  }
}
for (const sp of ['disk', 'rootDrive', 'rootFolder']) { const a = all['open ' + sp], b = all['head ' + sp]; console.log('parent with errors left out against landed', sp, Object.keys({ ...a, ...b }).filter((f) => a[f] !== b[f])); }
