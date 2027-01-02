import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, relative } from 'node:path';
export const win = process.platform === 'win32';
export const { REPO, WORK, LOGS } = process.env;
if (process.env.BAKE_CSS_LINT) throw new Error('BAKE_CSS_LINT is set');
export const SHA = { parent: 'd4ed89b555b4e17c3381cb32d2d0a7e68c18289f', head: '41f8b7b3e91c5a8b499c965c5107b3829e7f6c7b' };
export function sh(cmd, args, cwd, more = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, shell: win && /^(p?npm)$/.test(cmd), ...more });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} -> ${r.status}\n${(r.stdout ?? '').slice(-3000)}\n${(r.stderr ?? '').slice(-3000)}`);
  return r.stdout.trim();
}
const PACK = ['core', 'bundler-vite', 'compiler', 'codegen', 'debugger-frontend', 'screens', 'cli', 'react'];
const pack = (name, dest) => {
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dest, { recursive: true });
  sh('pnpm', ['pack', '--pack-destination', dest], join(REPO, 'packages', name));
  const f = readdirSync(dest).filter((x) => x.endsWith('.tgz'));
  if (f.length !== 1) throw new Error('pack ' + name);
  return join(dest, f[0]);
};
/** The checkout at one of the two commits, with its own @bake-native/react built and put into the npm install. */
export function phase(name) {
  sh('git', ['checkout', '-q', '--force', '--detach', SHA[name]], REPO);
  if (sh('git', ['rev-parse', 'HEAD'], REPO) !== SHA[name]) throw new Error('commit');
  sh('pnpm', ['--filter', '@bake-native/react', 'build'], REPO);
  const has = readFileSync(join(REPO, 'packages/react/dist/compiler.js'), 'utf8').includes('moduleNames');
  if (has !== (name === 'head')) throw new Error('the built compiler is not the one of ' + name);
  const npm = join(WORK, 'npm-install');
  if (!existsSync(npm)) {
    mkdirSync(npm, { recursive: true });
    const tar = {};
    for (const p of PACK) {
      const n = JSON.parse(readFileSync(join(REPO, 'packages', p, 'package.json'), 'utf8')).name;
      tar[n] = 'file:' + pack(p, join(WORK, 'tar', p)).replaceAll('\\', '/');
    }
    const dependencies = { ...tar, react: '19.3.1', 'react-dom': '19.3.1' };
    writeFileSync(join(npm, 'package.json'), JSON.stringify({ name: 'probe', private: true, type: 'module', dependencies, overrides: tar }));
    sh('npm', ['install', '--no-audit', '--no-fund'], npm);
  }
  const tgz = pack('react', join(WORK, 'tar', 'react-' + name));
  const at = join(npm, 'node_modules/@bake-native/react');
  const keep = existsSync(join(at, 'node_modules')); if (keep) throw new Error('nested modules in react');
  rmSync(at, { recursive: true, force: true }); mkdirSync(at, { recursive: true });
  sh('tar', ['-xzf', relative(at, tgz).replaceAll('\\', '/'), '--strip-components=1'], at);
  if (readFileSync(join(at, 'dist/compiler.js'), 'utf8').includes('moduleNames') !== (name === 'head')) throw new Error('npm react');
  process.env.BAKE_HERMESC = join(npm, 'node_modules/@bake-native', `toolchain-${process.platform}-x64`, 'bin', win ? 'hermesc.exe' : 'hermesc');
  if (!existsSync(process.env.BAKE_HERMESC)) throw new Error('no hermesc');
  console.log('phase', name, 'ready');
}
/** `@@id@@` in a source marks the place where an error with that id must be. */
export function app(dir, { files, targets, gen, after }, mode) {
  rmSync(dir, { recursive: true, force: true });
  const want = [];
  const config = (t) => `export default { renderer: 'react', targets: ${JSON.stringify(t)} };\n`;
  const all = { 'package.json': '{ "name": "probe", "private": true, "type": "module" }', 'bake.config.ts': config(targets), ...files };
  for (let [name, text] of Object.entries(all)) {
    for (let m; (m = /@@([a-z-]+)@@/.exec(text)); ) {
      const before = text.slice(0, m.index).split('\n');
      want.push(`${m[1]} ${name}:${before.length}:${before.at(-1).length + 1}`);
      text = text.slice(0, m.index) + text.slice(m.index + m[0].length);
    }
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  if (mode === 'npm') cpSync(join(WORK, 'npm-install/node_modules'), join(dir, 'node_modules'), { recursive: true });
  else symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), win ? 'junction' : 'dir');
  if (gen) {
    sh(process.execPath, [cli(dir, mode), 'native', 'view', 'gen', join(dir, 'native/views/Clip.view.json')], dir);
    if (!existsSync(join(dir, 'native/views/generated/Clip.js'))) throw new Error('no generated view');
    if (after) writeFileSync(join(dir, 'bake.config.ts'), config(after));
  }
  return want.sort();
}
export const cli = (dir, mode) => (mode === 'npm' ? join(dir, 'node_modules/bake-native/dist/bake.js') : join(REPO, 'packages/cli/dist/bake.js'));
export function hashes(dir) {
  const out = {};
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (!p.endsWith('.map')) out[relative(dir, p).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16); } };
  if (existsSync(dir)) walk(dir);
  return out;
}
export async function bake(dir, mode, target, { root, out, cwd = dir, realOut }) {
  rmSync(realOut, { recursive: true, force: true });
  const args = [cli(dir, mode), 'build', '-t', target, '--json', ...(root ? ['--root', root] : []), ...(out ? ['--out', out] : [])];
  const env = { ...process.env, NO_COLOR: '1' };
  const r = await new Promise((done) => {
    const p = spawn(process.execPath, args, { cwd, env }); let so = '', se = '';
    p.stdout.on('data', (d) => (so += d)); p.stderr.on('data', (d) => (se += d));
    p.on('error', (e) => done({ status: -1, so, se: se + e })); p.on('close', (status) => done({ status, so, se }));
  });
  let found = null, lines = [];
  try {
    const t = Object.values(JSON.parse(r.so.slice(r.so.indexOf('{'))).targets)[0];
    found = (t.errors ?? []).map((e) => `${e.id} ${e.file}:${e.line}:${e.column}`).sort();
    lines = t.diagnostics ?? [];
  } catch {}
  const files = hashes(realOut);
  return { status: r.status, found, lines: lines.slice(0, 6), files, tail: found && (found.length || r.status === 0) ? '' : (r.so + r.se).slice(-1500) };
}
export const log = (row) => { appendFileSync(join(LOGS, 'rows.jsonl'), JSON.stringify(row) + '\n'); };
export async function pool(jobs, n = 4) { const q = [...jobs]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await q.shift()(); })); }

const spec = JSON.stringify({ format: 1, kind: 'view', name: 'Clip', doc: 'A clip.', size: 'css', props: { source: { type: 'string' } } });
const view = { 'native/views/Clip.view.json': spec };
const web = { ...view, 'native/views/Clip.web.js': 'export const defineClipElement = () => {};\n' };
const imp = `import { Clip } from '../native/views/generated/Clip.js';\n`;
const plain = `import { View, Text } from '@bake-native/react';\n`;
const typo = `import { createElement } from 'react';\n\n// a comment\nexport const Part = () =>\n  createElement(@@element-unknown@@'typo', null);\n`;
const good = `import { Text } from '@bake-native/react';\nexport const Part = () => <Text>part</Text>;\n`;
const usePart = (path) => `${plain}import { Part } from '${path}';\nexport const App = () => (\n  <View>\n    <Text>Hello</Text>\n    <Part />\n  </View>\n);\n`;
const PW = ['web', 'windows'], V = ['ios', 'web'];
export const APPS = {
  plain: { files: { 'src/App.tsx': usePart('./Part.tsx'), 'src/Part.tsx': good }, targets: PW, build: PW },
  clipWeb: { files: { ...web, 'src/App.tsx': `${imp}export const App = () => (\n  <Clip source="a" />\n);\n` }, targets: V, gen: 1, build: ['web'] },
  clipOnly: { files: { ...view, 'src/App.tsx': `${imp}export const App = () => (\n  <@@view-web@@Clip source="a" />\n);\n` }, targets: ['ios'], after: V, gen: 1, build: ['web'] },
  clipWrong: { files: { ...web, 'src/App.tsx': `${imp}import { Part } from './Part.tsx';\nexport const App = () => (\n  <>\n    <Clip source="a" @@view-prop@@sauce="b" />\n    <Part />\n  </>\n);\n`, 'src/Part.tsx': `import { Clip } from '../native/views/generated/Clip.js';\n\nexport const Part = () => <Clip @@view-value@@source={5} />;\n` }, targets: V, gen: 1, build: ['web'] },
  clipOnlyWrong: { files: { ...view, 'src/App.tsx': `${imp}\nexport const App = () => (\n  <@@view-web@@Clip @@view-prop@@sauce="b" />\n);\n` }, targets: ['ios'], after: V, gen: 1, build: ['web'] },
  plainWrong: { files: { 'src/App.tsx': usePart('./Part.tsx'), 'src/Part.tsx': typo }, targets: PW, build: PW },
  outsideWrong: { files: { 'src/App.tsx': usePart('../../shared/Part.tsx') }, outside: typo, targets: PW, build: PW },
};
export const EXTRA = {
  twoNames: { files: { ...web, 'src/App.tsx': `${imp}import { Clip as Two } from '../native/views/generated/clip.js';\nexport const App = () => (\n  <><Clip source="a" /><Two source="b" /></>\n);\n` }, targets: V, gen: 1 },
  query: { files: { 'src/App.tsx': usePart('./Part.tsx?v=1'), 'src/Part.tsx': typo }, targets: PW },
};
export const low = (p) => p[0].toLowerCase() + p.slice(1);
export const flip = (p) => { const { root } = parse(p); return root + p.slice(root.length).replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())); };
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
