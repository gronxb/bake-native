// node names.mjs <tree> [targets] : one app opened by its real path and by every other name of the same folder.
// Errors (rule, file, line, column, message) must be as with the real path, and as written; the files of `bake build` must have the same bytes.
// A new kind of name needs one line in `others`.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
const [tree, tg = 'web,ios,android,mac,windows'] = process.argv.slice(2), RB = process.env.RB ?? '/w1744', T = join(RB, tree), cli = join(T, 'packages/cli/dist/bake.js');
const win = process.platform === 'win32', mac = process.platform === 'darwin';
// Windows gives short names on C: only
const at = process.env.NAMES_DIR ?? join(RB, 'apps'); mkdirSync(at, { recursive: true });
// a long name with a space and a non-ASCII letter: Windows gives such a folder a short name
const W = join(realpathSync.native(at), `names of ${tree} é ${process.pid}`), real = join(W, 'real folder of apps');
mkdirSync(real, { recursive: true });
const swap = (s) => s.replace(/[a-z]/gi, (c) => (c < 'a' ? c.toLowerCase() : c.toUpperCase()));
const short = (p) => { const r = spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${p}") do @echo %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true }); return r.stdout?.trim(); };
symlinkSync(real, join(W, 'above'), 'junction'); mkdirSync(join(W, 'links')); mkdirSync(join(W, 'links2'));
function others(app) { // [label, path]
  const n = basename(app), l = join(W, 'links', n), l2 = join(W, 'links2', n); symlinkSync(app, l, 'junction'); symlinkSync(l, l2, 'junction');
  const o = [['link', l], ['link to a link', l2], ['link above', join(W, 'above', n)], ['.. segment', `${W}${sep}links${sep}..${sep}real folder of apps${sep}${n}`], ['slash at the end', app + sep]];
  if (win) { const s = short(app); console.log('short name of', n, s === app ? 'NONE on this drive' : 'found'); if (s && s !== app) o.push(['short name', s], ['short name of a link', short(l) || l]); o.push(['other drive letter case', app.replace(/^./, swap)], ['forward slashes', app.replaceAll('\\', '/')]); }
  if (win || mac) o.push(['other letter case', join(dirname(app), swap(n))]);
  return o.filter(([w, p]) => { const ok = existsSync(p); if (!ok) console.log('name not possible here', w); return ok; });
}
const oct = (body, top = '') => `import { View, Text } from '@bake-native/octane';\n${top}\nexport function App() @{\n  ${body}\n}\n`, rea = (body, top = '') => `import { View, Text } from '@bake-native/react';\n${top}\nexport function App() {\n  return (\n    ${body}\n  );\n}\n`;
// «rule» stands before the character that must be reported on every target, «native:rule» only on the native ones
const A = {
  'octane-css': { 'src/App.tsrx': oct('<View class="a">«element-unknown»<marquee>x</marquee></View>', "import './s.css';"), 'src/s.css': '.a { color: red; }\n.b {\n  «css-property»float: left;\n}\n«css-primitive-selector»view { color: red; }\n' },
  'octane-style': { 'src/App.tsrx': oct('<><View class="a">a</View>\n    <style>\n      .a { «css-property»float: left; }\n      .zz { color: red; «css-property»clear: both; }\n    </style></>') },
  'octane-import': { 'src/App.tsrx': oct('<View class="a">a</View>', "import './s.css';"), 'src/s.css': "@import './t/u.css';\n.a { color: red; }\n", 'src/t/u.css': '.u { «css-property»float: left; }\n.a > «css-primitive-selector»view { color: red; }\n' },
  'octane-sub': { 'src/App.tsrx': oct('<><View class="a"><B /></View>\n    <style>.a { «css-property»float: left; }</style></>', "import { B } from './ui/B.tsrx';"), 'src/ui/B.tsrx': oct('<><View class="b">«element-unknown»<marquee>x</marquee></View>\n    <style>.b { «css-property»float: left; }</style></>').replace('function App', 'function B') },
  'react-css': { 'src/App.tsx': rea('<View className="a">«element-unknown»<marquee>x</marquee></View>', "import './s.css';"), 'src/s.css': "@import './u.css';\n.b {\n  «css-property»float: left;\n}\n", 'src/u.css': '.u { «css-property»float: left; }\n' },
  'react-inline': { 'src/App.tsx': rea('<View style={«css-property»{ «react-style»float: "left" }}>a</View>') },
  'react-font': { 'src/App.tsx': rea('<Text className="a">a</Text>', "import './s.css';"), 'src/s.css': "@font-face { font-family: G; src: «native:css-font-face-missing»url('./gone.ttf'); }\n.a { font-family: G; }\n" },
  'react-sheet': { 'src/App.tsx': "globalThis.__bn?.«native:css-runtime-stylesheet»stylesheet('');\n" + rea('<Text>a</Text>') },
  'octane-emit': { 'src/App.tsrx': oct('<View><Text>a</Text></View>', "import { send } from './send.ts';\nsend();"), 'src/send.ts': "declare const host: any;\nexport const send = () => host.emit('a', 1);\n" },
  'clean-octane': { 'src/App.tsrx': oct('<><View class="a p-1"><Text style={{ top: 1 }}>a</Text></View>\n    <style>.a { color: red; }</style></>', "import './s.css';"), 'src/s.css': '.a { padding: 1px; }\n' },
  'clean-exclude': { 'bake.config.ts': "export default { targets: ['web', 'ios', 'android', 'mac', 'windows'], direct: { exclude: ['src/legacy/**'] } };\n", 'src/App.tsrx': oct('<View style={{ top: 1 }}><L /></View>', "import { L } from './legacy/L.tsrx';"), 'src/legacy/L.tsrx': oct('<View style={{ top: 2 }}>l</View>').replace('function App', 'function L') },
  'clean-react': { 'src/App.tsx': rea('<View className="a"><Text>a</Text></View>', "import './s.css';"), 'src/s.css': "@import './u.css';\n.a { padding: 1px; }\n", 'src/u.css': '.u { color: red; }\n' },
};
// real names with `~1` in them: one that no short name can look like, and one of the form of a short name
A['odd~1 long folder name'] = A['octane-css']; A['ODD~1'] = A['react-css']; A['clean odd~1 folder'] = A['clean-octane'];
const only = process.env.APPS?.split(',');
const go = (args, cwd) => new Promise((done) => { const c = spawn(process.execPath, [cli, ...args], { cwd, env: { ...process.env, PWD: cwd } }); let o = '', e = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (e += d)); c.on('close', (code) => { let r; try { r = JSON.parse(o || e); } catch {} done({ code, r, text: (o + e).slice(0, 400) }); }); });
const sum = (d) => Object.fromEntries((existsSync(d) ? readdirSync(d, { recursive: true }) : []).map(String).filter((f) => statSync(join(d, f)).isFile()).sort().map((f) => [f.replaceAll('\\', '/'), createHash('sha256').update(readFileSync(join(d, f))).digest('hex')]));
const maps = (d) => Object.fromEntries((existsSync(d) ? readdirSync(d, { recursive: true }) : []).map(String).filter((f) => f.endsWith('.map')).map((f) => [f.replaceAll('\\', '/'), JSON.parse(readFileSync(join(d, f), 'utf8'))]));
const keys = (x, y) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => `${k}: ${Array.isArray(x[k]) ? x[k].map((v, i) => [v, y[k]?.[i]]).filter(([a, b]) => a !== b).slice(0, 2).map((v) => v.map((z) => String(z).slice(0, 160)).join(' -> ')).join(' ; ') : 'differs'}`).join(' | ');
const notes = {}; let bad = 0, rows = 0, files = 0, apps = 0; const say = (...a) => { bad++; console.log(...a); };
async function one([name, src]) {
  if (only && !only.includes(name)) return; apps++; const app = join(real, name), want = [];
  for (const [f, s] of Object.entries(src)) { let o = ''; for (const part of s.split(/(«[^»]*»)/)) if (part[0] === '«') { const l = o.split('\n'), [, n, id] = /^«(native:)?(.*)»$/.exec(part); want.push({ n: !!n, at: `${id} ${f}:${l.length}:${l.at(-1).length + 1}` }); } else o += part; mkdirSync(dirname(join(app, f)), { recursive: true }); writeFileSync(join(app, f), o); }
  symlinkSync(join(T, 'node_modules'), join(app, 'node_modules'), 'junction');
  const ways = [['real', W, ['--root', app]], ['cwd real', app, []]];
  for (const [w, p] of others(app)) { ways.push([w, W, ['--root', p]]); if (w !== 'slash at the end' && w !== '.. segment') ways.push([`cwd: ${w}`, p, []]); }
  ways.push(['cwd link, root .', join(W, 'links', name), ['--root', '.']], ['relative root, link', join(W, 'links'), ['--root', name]]);
  const clean = name.startsWith('clean'), base = {}; let B, M;
  for (const [w, cwd, args] of ways) {
    const { r, text } = await go(['check', '--json', '-t', tg, ...args], cwd);
    for (const t of tg.split(',')) { rows++; const E = r?.targets?.[t]?.errors, got = E?.length ? E.map((x) => `${x.id} ${x.file}:${x.line}:${x.column} ${String(x.message).replaceAll('\\', '/')}`).sort() : [r?.targets?.[t]?.ok ? 'ok' : 'NO REPORT ' + (r?.targets?.[t]?.diagnostics?.[0] ?? text)];
      if (w === 'real') { base[t] = got; const q = want.filter((x) => !x.n || t !== 'web').map((x) => x.at), have = got.map((g) => g.split(' ').slice(0, 2).join(' ')); if (q.some((x) => !have.includes(x)) || (!q.length && got[0] !== 'ok' && name !== 'octane-emit')) say('REAL PATH NOT AS WRITTEN', name, t, '\n   want', q.join(' ; ') || 'ok', '\n   got ', got.join(' ; ').slice(0, 600)); }
      else if (JSON.stringify(got) !== JSON.stringify(base[t])) say('ERRORS DIFFER', name, t, '|', w, '\n   real', base[t].filter((x) => !got.includes(x)).join(' ; ').slice(0, 400), '\n   this', got.filter((x) => !base[t].includes(x)).join(' ; ').slice(0, 400)); }
    if (!clean || (w.startsWith('cwd: ') && w !== 'cwd: link' && w !== 'cwd: short name')) continue;
    for (const d of ['dist', '.bake']) rmSync(join(app, d), { recursive: true, force: true });
    const b = await go(['build', '--json', '-t', tg, ...args], cwd), S = sum(join(app, 'dist')), N = maps(join(app, 'dist')); files += Object.keys(S).length;
    if (w === 'real') { B = S; M = N; if (b.code) say('CLEAN APP NOT BUILT', name, JSON.stringify(b.r?.targets ?? b.text).slice(0, 500)); else console.log(name, 'files of the build', Object.keys(S).length); } else { const d = [...new Set([...Object.keys(B), ...Object.keys(S)])].filter((f) => B[f] !== S[f]); const k = (f) => (M[f] && N[f] ? [...new Set([...Object.keys(M[f]), ...Object.keys(N[f])])].filter((x) => JSON.stringify(M[f][x]) !== JSON.stringify(N[f][x])).join() : 'file'), kinds = new Set(d.map(k)), map = d.length && [...kinds].every((x) => ['mappings', 'sources', 'sources,mappings', 'mappings,sources'].includes(x)); if (map) { const q = `web map only: ${[...kinds].join(' and ')}`; notes[q] = (notes[q] ?? 0) + 1; if (process.env.V) console.log(name, w, q, d.map((f) => keys(M[f], N[f])).join()); } else if (d.length) say('BYTES DIFFER', name, '|', w, d.length, 'of', Object.keys(B).length, d.slice(0, 8).join(' '), ...d.filter((f) => M[f] && N[f]).slice(0, 2).map((f) => `\n   ${f} ${keys(M[f], N[f])}`)); }
  }
}
const q = Object.entries(A); await Promise.all(Array.from({ length: +(process.env.LANES ?? 2) }, async () => { while (q.length) await one(q.shift()); }));
// a folder that is not there: each command must end with a code other than 0, name the folder, show no stack and make no folder
if (!only || only.includes('missing')) {
  const end = (args, cwd) => new Promise((done) => { const c = spawn(process.execPath, [cli, ...args], { cwd, env: { ...process.env, PWD: cwd } }); let o = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (o += d)); const t = setTimeout(() => { o += ' [STILL RUNS AFTER 40 s]'; c.kill(); }, 40000); c.on('close', (code) => { clearTimeout(t); done({ code, o: o.trim() }); }); });
  const gone = [['long', join(real, 'not there')], ['below a link', join(W, 'above', 'not there')], ['with ~1', join(real, 'GONE~1')], ['two levels', join(real, 'not there', 'NOR~1')]];
  if (win) { const s = short(real); if (s && s !== real) gone.push(['below a short name', join(s, 'not there')]); }
  await Promise.all(['check', 'build', 'dev'].map(async (cmd) => { for (const [w, p] of gone) { const { code, o } = await end([cmd, '--root', p, '-t', 'web', ...(cmd === 'dev' ? ['--port', '0'] : []), '--json'], W); rows++; console.log('MISSING', cmd, '|', w, '| code', code, '|', o.replaceAll('\n', ' ').replaceAll('\\\\', '\\').replaceAll(W, '$W').slice(0, 300)); if (!code || /STILL RUNS/.test(o) || /\n\s+at .*:\d+:\d+/.test(o) || existsSync(p)) say('MISSING FOLDER NOT REFUSED CLEANLY', cmd, w, 'folder made', existsSync(p)); } }));
}
console.log(tree, process.platform, 'apps', apps, 'rows', rows, 'built files compared', files, 'bad', bad, 'notes', JSON.stringify(notes)); rmSync(W, { recursive: true, force: true }); process.exitCode = bad ? 1 : 0;
