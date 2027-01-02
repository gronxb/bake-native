import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { APPS, EXTRA, WORK, app, bake, flip, log, low, phase, pool, same } from './lib.mjs';
const rows = [];
const put = (r) => { rows.push(r); log(r); console.log('row', r.kind, r.phase, r.mode ?? '', r.id ?? '', r.target ?? '', r.sp ?? '', r.right ? 'right' : 'WRONG', r.status, (r.found ?? []).slice(0, 2).join(', '), r.files?.['windows/app.js'] ? 'app.js made' : 'no app.js'); };
const spellings = (R) => {
  const O = join(R, 'dist'), E = join(WORK, 'Elsewhere', R.slice(WORK.length + 1));
  return {
    disk: { root: R, out: O, realOut: O }, outDrive: { root: R, out: low(O), realOut: O }, rootDrive: { root: low(R), out: O, realOut: O },
    bothDrive: { root: low(R), out: low(O), realOut: O }, outFolder: { root: R, out: flip(O), realOut: O }, rootFolder: { root: flip(R), out: O, realOut: O },
    bothFolder: { root: flip(R), out: flip(O), realOut: O }, all: { root: low(flip(R)), out: low(O), realOut: O }, cwdOnly: { cwd: low(R), realOut: O },
    rootDriveOnly: { root: low(R), realOut: O }, rootFolderOnly: { root: flip(R), realOut: O },
    elsewhere: { root: R, out: low(E), realOut: E },
  };
};
for (const name of ['parent', 'head']) {
  phase(name);
  const jobs = [];
  for (const mode of ['linked', 'npm'])
    for (const [id, a] of Object.entries(APPS).filter(([, a]) => a.build.includes('windows')))
      jobs.push(async () => {
        const R = join(WORK, 'Apps-' + mode, id, 'App');
        const want = app(R, a, mode);
        if (a.outside) {
          const at = a.outside.slice(0, a.outside.indexOf('@@')).split('\n');
          want.push(`element-unknown ../shared/Part.tsx:${at.length}:${at.at(-1).length + 1}`);
          mkdirSync(join(R, '../shared'), { recursive: true });
          writeFileSync(join(R, '../shared/Part.tsx'), a.outside.replace(/@@[a-z-]+@@/, ''));
          if (mode === 'npm') return; // react would not be found from a folder beside the install
          try { symlinkSync(join(R, 'node_modules'), join(R, '../node_modules'), 'junction'); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        }
        for (const target of a.build.filter((t) => t === 'windows'))
          for (const [sp, s] of Object.entries(spellings(R))) {
            const r = await bake(R, mode, target, s);
            const right = want.length ? r.status !== 0 && same(r.found, want) : r.status === 0 && Object.keys(r.files).length > 1;
            put({ kind: 'matrix', phase: name, mode, id, target, sp, right, want, ...r });
            if (sp === 'disk' && target === 'web' && id === 'plain' && mode === 'linked') { const again = await bake(R, mode, target, s); put({ kind: 'twice', phase: name, equal: same(r.files, again.files) }); }
            if (target === 'web' && id === 'plain' && ['disk', 'bothDrive'].includes(sp) && r.status === 0) { let n = []; for (const f of readdirSync(join(s.realOut, 'web'))) if (/NOTICES.*json/.test(f)) n = JSON.parse(readFileSync(join(s.realOut, 'web', f), 'utf8')); put({ kind: 'notices', phase: name, mode, sp, probe: JSON.stringify(n).includes('"probe"') }); }
          }
      });
  await pool(jobs);
  // The limits of the closing text, and folders that tell a.js from A.js.
  if (process.env.LIMITS) for (const [id, a] of Object.entries(EXTRA)) {
    const R = join(WORK, 'Extra', id, 'App'); app(R, a, 'linked');
    for (const sp of ['disk', 'outDrive']) { const r = await bake(R, 'linked', 'web', spellings(R)[sp]); put({ kind: 'limit', phase: name, id, sp, ...r }); }
  }
  if (process.env.LIMITS) {
    const R = join(WORK, 'Apps-linked/clipWeb/App'); const O = join(R, 'dist');
    const letter = 'XYWVU'.split('').find((l) => spawnSync('cmd', ['/c', 'vol', l + ':']).status !== 0);
    const sub = spawnSync('subst', [letter + ':', R], { encoding: 'utf8' });
    put({ kind: 'limit', phase: name, id: 'subst', made: sub.status, ...(await bake(R, 'linked', 'web', { root: letter + ':\\', out: letter + ':\\dist', cwd: WORK, realOut: O })) });
    spawnSync('subst', [letter + ':', '/d']);
    const unc = `\\\\localhost\\${R[0]}$${R.slice(2)}`;
    put({ kind: 'limit', phase: name, id: 'unc', ...(await bake(R, 'linked', 'web', { root: unc, out: unc + '\\dist', cwd: WORK, realOut: O })) });
    const J = join(WORK, 'Junction-' + name); symlinkSync(R, J, 'junction');
    put({ kind: 'limit', phase: name, id: 'junction-root-and-out', ...(await bake(R, 'linked', 'web', { root: J, out: join(J, 'dist'), cwd: WORK, realOut: O })) });
    put({ kind: 'limit', phase: name, id: 'junction-out', ...(await bake(R, 'linked', 'web', { root: R, out: join(J, 'dist'), cwd: WORK, realOut: O })) });
    const short = spawnSync('cmd', ['/d', '/c', `for %I in ("${R}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
    if (short && short.toLowerCase() !== R.toLowerCase()) put({ kind: 'limit', phase: name, id: 'short-name', short, ...(await bake(R, 'linked', 'web', { root: R, out: short + '\\dist', cwd: WORK, realOut: O })) });
    else console.log('no short name on this drive:', short);
  }
  {
    const R = join(WORK, 'Twins/App-' + name);
    app(R, APPS.plain, 'linked');
    const fs = spawnSync('fsutil', ['file', 'setCaseSensitiveInfo', join(R, 'src/twin'), 'enable'], { encoding: 'utf8' });
    mkdirSync(join(R, 'src/twin'), { recursive: true });
    const on = spawnSync('fsutil', ['file', 'setCaseSensitiveInfo', join(R, 'src/twin'), 'enable'], { encoding: 'utf8' });
    writeFileSync(join(R, 'src/twin/View.tsx'), `import { Text } from '@bake-native/react';\nexport const Upper = () => <Text>upper</Text>;\n`);
    writeFileSync(join(R, 'src/twin/view.tsx'), `import { createElement } from 'react';\n\nexport const Lower = () => createElement('typo');\n`);
    const two = readdirSync(join(R, 'src/twin')).length === 2;
    if (!two) console.log('no case-sensitive folder:', fs.stdout, on.stdout, on.stderr);
    else {
      writeFileSync(join(R, 'src/App.tsx'), `import { View } from '@bake-native/react';\nimport { Upper } from './twin/View.tsx';\nimport { Lower } from './twin/view.tsx';\nexport const App = () => <View><Upper /><Lower /></View>;\n`);
      const want = ['element-unknown src/twin/view.tsx:3:42'];
      for (const sp of ['disk', 'outDrive', 'bothDrive', 'outFolder']) for (const target of ['windows']) { const r = await bake(R, 'linked', target, spellings(R)[sp]); put({ kind: 'twins', phase: name, sp, target, right: r.status !== 0 && same(r.found, want), want, ...r }); }
    }
  }
}
// Report
const key = (r) => [r.mode, r.id, r.target, r.sp].join(' ');
const at = (p) => new Map(rows.filter((r) => r.kind === 'matrix' && r.phase === p).map((r) => [key(r), r]));
const P = at('parent'), H = at('head');
let equal = 0, unequal = 0, lost = 0;
for (const [k, h] of H) {
  const p = P.get(k); let bytes = '';
  if (p.status === 0 && h.status === 0) { bytes = same(p.files, h.files) ? `same ${Object.keys(h.files).length} files` : 'DIFFERENT ' + Object.keys({ ...p.files, ...h.files }).filter((f) => p.files[f] !== h.files[f]); bytes.startsWith('same') ? equal++ : unequal++; }
  if (p.right && !h.right) lost++;
  console.log(`${h.right ? 'right' : 'WRONG'} (parent ${p.right ? 'right' : 'wrong'}) ${k} | head ${h.status} ${h.found?.join(', ')} | parent ${p.status} ${p.found?.join(', ')} ${bytes}`);
  if (!h.right) console.log('   want', h.want, h.tail, h.lines.join('\n'));
  if (p.tail && !p.right) console.log('   parent said', p.tail.slice(-500));
}
for (const r of rows.filter((r) => r.kind !== 'matrix')) console.log(r.kind, r.phase, r.id ?? '', r.sp ?? '', r.target ?? '', r.mode ?? '', JSON.stringify({ right: r.right, status: r.status, found: r.found, equal: r.equal, app: r.probe, made: r.made, short: r.short }), r.tail ?? '');
for (const [n, m] of [['parent', P], ['head', H]]) for (const mode of ['linked', 'npm']) { const s = new Set([...m.values()].filter((r) => r.mode === mode && r.id === 'plain' && r.target === 'windows' && r.status === 0).map((r) => r.files['windows/app.js'])); console.log('windows app.js of plain', n, mode, 'different contents over the spellings:', s.size); }
for (const [n, m] of [['parent', P], ['head', H]]) console.log('windows app.js files really made by', n, [...m.values()].filter((r) => r.files['windows/app.js']).length, 'app.hbc', [...m.values()].filter((r) => r.files['windows/app.hbc']).length);
const count = (m) => [...m.values()].filter((r) => r.right).length;
console.log(`TOTAL matrix ${H.size}: parent right ${count(P)}, head right ${count(H)}, lost ${lost}; bytes equal ${equal}, different ${unequal}`);
const twins = rows.filter((r) => r.kind === 'twins' && r.phase === 'head');
console.log(`TWINS head ${twins.filter((r) => r.right).length} of ${twins.length}`);
if (![...H.values()].some((r) => r.files['windows/app.js'])) throw new Error('the landed commit made no app.js');
if (twins.length !== 4 || twins.some((r) => !r.right)) process.exitCode = 1;
if (count(P) === H.size) throw new Error('the probe does not show the defect');
if (count(H) !== H.size || unequal || lost) process.exitCode = 1;
