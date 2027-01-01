// What `bake build -t web` of a React app answers for each spelling of its output folder. node out-probe.mjs <repo>
// Apps: good; bad (a prop that View does not have); view (a native view generated without web). Both installs.
import { spawn, spawnSync } from 'node:child_process'; import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, parse, relative } from 'node:path'; import { tmpdir } from 'node:os';
const repo = process.argv[2], win = process.platform === 'win32', node = process.execPath;
const short = tmpdir(), base = join(realpathSync.native(short), 'out-probe'); rmSync(base, { recursive: true, force: true }); mkdirSync(base, { recursive: true });
console.log('temp', short, '->', base);
const spec = readFileSync(join(repo, 'packages/cli/test/native-views.fixture-video.json'), 'utf8').replaceAll('bake-video', 'bake-clip').replace('"Video"', '"Clip"');
const sources = {
  css: `export const App = () => <view className="a"><view /></view>;\n`,
  good: `export const App = () => <view className="a"><text>Hello</text></view>;\n`,
  own: `import { Pressable, Switch, Text, TextInput, View } from '@bake-native/react';\nexport const App = () => <View className="a"><Text>Hello</Text><TextInput /><Switch /><Pressable><Text>Go</Text></Pressable></View>;\n`,
  clip: `import { Clip } from '../native/views/generated/Clip.js';\nexport const App = () => <Clip source="a.mp4" />;\n`,
  bad: `import { View } from '@bake-native/react';\nexport const App = () => <View className="a" wrongProp="x" />;\n`,
  view: `import { Clip } from '../native/views/generated/Clip.js';\nexport const App = () => <Clip source="a.mp4" />;\n`,
};
if (process.env.ONLY) for (const k in sources) if (!process.env.ONLY.split(',').includes(k)) delete sources[k];
const run = (args, cwd, env = {}) => new Promise((done) => { const c = spawn(node, args, { cwd, env: { ...process.env, ...env } }); let out = '', err = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (err += d)); const t = setTimeout(() => c.kill(), 120000); c.on('close', (status) => { clearTimeout(t); done({ status, out, err }); }); });
const installs = { linked: {}, packed: {} };
// linked: node_modules is a junction to the repository's. packed: tarballs of the packages, installed by npm.
const packs = join(base, 'packs'); mkdirSync(packs);
const names = ['core', 'compiler', 'codegen', 'bundler-vite', 'debugger-frontend', 'screens', 'cli', 'react'];
for (const n of names) { const r = spawnSync('pnpm', ['pack', '--pack-destination', packs], { cwd: join(repo, 'packages', n), encoding: 'utf8', shell: true }); if (r.status) throw new Error(n + r.stdout + r.stderr); }
const store = join(base, 'store'); mkdirSync(store);
const react = JSON.parse(readFileSync(join(repo, 'node_modules/react/package.json'))).version;
const tars = Object.fromEntries(readdirSync(packs).map((f) => [f.startsWith('bake-native-0') || /^bake-native-\d/.test(f) ? 'bake-native' : '@bake-native/' + f.replace(/^bake-native-/, '').replace(/-\d+\.\d+\.\d+.*$/, ''), 'file:' + join(packs, f).replaceAll('\\', '/')]));
console.log(Object.keys(tars).join(' '));
writeFileSync(join(store, 'package.json'), JSON.stringify({ private: true, dependencies: { ...tars, react, 'react-dom': react }, overrides: tars }));
{ const r = spawnSync('npm', ['install', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: store, encoding: 'utf8', shell: true }); if (r.status) throw new Error(r.stdout + r.stderr); }
for (const kind in installs) {
  installs[kind].bake = kind === 'linked' ? join(repo, 'packages/cli/dist/bake.js') : null;
  for (const name in sources) {
    const root = join(base, kind, 'App-' + name); installs[kind][name] = root; mkdirSync(join(root, 'src'), { recursive: true });
    if (kind === 'linked') symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    else cpSync(join(store, 'node_modules'), join(root, 'node_modules'), { recursive: true, verbatimSymlinks: true });
    writeFileSync(join(root, 'package.json'), '{"private":true,"type":"module"}');
    writeFileSync(join(root, 'bake.config.ts'), `export default { renderer: 'react', targets: ['ios', 'windows', 'web'] };\n`);
    writeFileSync(join(root, 'src/App.tsx'), `import './styles.css';\n` + sources[name]); writeFileSync(join(root, 'src/styles.css'), name === 'css' ? '.a { color: red }\n.a > view { float: left }\n' : '.a { color: red }\n');
    if (name === 'view' || name === 'clip') {
      mkdirSync(join(root, 'native/views'), { recursive: true }); writeFileSync(join(root, 'native/views/Clip.view.json'), spec);
      // Generated while the app had no web target, so the component has no web side.
      const config = readFileSync(join(root, 'bake.config.ts'), 'utf8'); if (name === 'view') writeFileSync(join(root, 'bake.config.ts'), `export default { renderer: 'react', targets: ['ios'] };\n`);
      const bake = installs[kind].bake ?? join(root, 'node_modules/bake-native/dist/bake.js');
      const r = spawnSync(node, [bake, 'native', 'view', 'gen', join(root, 'native/views/Clip.view.json')], { cwd: root, encoding: 'utf8' }); if (r.status) console.log('view gen', r.stdout, r.stderr); writeFileSync(join(root, 'bake.config.ts'), config);
      if (name === 'clip') { writeFileSync(join(root, 'native/views/Clip.web.js'), `export function defineClipElement() {\n  if (!customElements.get('bake-clip')) customElements.define('bake-clip', class extends HTMLElement {});\n}\n`); const f = readdirSync(join(root, 'native/views'), { recursive: true }); if (kind === 'linked') console.log('clip files', f.join(' ')); }
    }
  }
}
const lower = (p) => p[0].toLowerCase() + p.slice(1);
const spell = {
  'as on the disk': (r, o) => [r, o],
  'lower drive, out': (r, o) => [r, lower(o)],
  'lower drive, root': (r) => [lower(r), null],
  'other case of a folder': (r, o) => [r, o.replace('App-', 'APP-')],
  'short name': (r, o) => [r, join(short, relative(realpathSync.native(short), o))],
  'junction': (r, o) => { const link = r + '-link'; if (!existsSync(link)) symlinkSync(r, link, 'junction'); return [r, join(link, relative(r, o))]; },
};
if (win) { const r = spawnSync('subst', ['S:', base], { encoding: 'utf8' }); console.log('subst', r.status, r.stdout, r.stderr); const s = (p) => 'S:\\' + relative(base, p); spell['subst drive, out'] = (r, o) => [r, s(o)]; spell['subst drive, root'] = (r) => [s(r), null]; }
const files = (d) => existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.map')).map((e) => join(e.parentPath, e.name)).sort() : [];
const hash = (d) => { const h = createHash('sha256'); for (const f of files(d)) h.update(relative(d, f).replaceAll('\\', '/')).update(readFileSync(f)); return h.digest('hex').slice(0, 12); };
const say = (r) => { let j; try { j = JSON.parse(r.out); } catch { return 'no JSON: ' + (r.out + r.err).slice(0, 300); } const t = Object.values(j.targets ?? { x: j })[0]; const e = t.errors ?? j.errors ?? []; return `${r.status === 0 ? 'passes' : 'refused'} ${e.length} ${[...new Set(e.map((x) => `${x.id}@${x.file}:${x.line}`))].slice(0, 3).join(' ')}${r.status && !e.length ? JSON.stringify(j).slice(0, 300) : ''}`; };
const jobs = []; let first = {};
for (const kind in installs) for (const name in sources) for (const s in spell) jobs.push(async () => {
  const root = installs[kind][name], bake = installs[kind].bake ?? join(root, 'node_modules/bake-native/dist/bake.js'), real = join(root, 'dist-' + Object.keys(spell).indexOf(s)); mkdirSync(real);
  const [r, o] = spell[s](root, real); const t = performance.now();
  const answer = await run([bake, 'build', '--root', r, '-t', 'web', '--json', ...(o ? ['--out', o] : [])], repo);
  if (answer.status && !first[kind + name]) first[kind + name] = answer.out.slice(0, 1500);
  return `${kind.padEnd(7)}${name.padEnd(5)}${s.padEnd(24)} ${say(answer)} ${answer.status === 0 ? 'sha ' + hash(join(o ? real : join(root, 'dist'), 'web')) : ''} ${Math.round(performance.now() - t)} ms`; });
for (const kind in installs) for (const [label, args, env] of [['check', ['check', '-t', 'web'], {}], ['check, TEMP lower drive', ['check', '-t', 'web'], { TEMP: lower(short), TMP: lower(short), TMPDIR: win ? undefined : short }], ['native, lower drive', ['build', '-t', 'windows', '--out', 'OUT'], {}]]) for (const name of ['good', 'own', 'bad'].filter((n) => sources[n])) jobs.push(async () => {
  const root = installs[kind][name], bake = installs[kind].bake ?? join(root, 'node_modules/bake-native/dist/bake.js');
  const a = args.map((x) => x === 'OUT' ? lower(join(root, 'dist-n')) : x); const answer = await run([bake, a[0], '--root', label.startsWith('native') ? lower(root) : root, '--json', ...a.slice(1)], repo, env); return `${kind.padEnd(7)}${name.padEnd(5)}${label.padEnd(24)} ${say(answer)}`; });
const out = []; let at = 0; await Promise.all([1, 2, 3].map(async () => { while (at < jobs.length) { const i = at++; out[i] = await jobs[i]().catch((e) => 'ERROR ' + e.message); } }));
console.log(out.join('\n')); for (const k in first) console.log('--- first refusal', k, '\n' + first[k]);
