// node tests/style-order/bench/build.mjs [base] : writes {old,new}-{react,octane}.js next to this file. "old" reads the packages of base.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import { pathToFileURL } from 'node:url'; import { createRequire } from 'node:module'; import { resolve } from 'node:path';
const out = import.meta.dirname, repo = resolve(out, '../../..').replaceAll('\\', '/'); const base = process.argv[2] ?? '33c8c67f6';
const rq = createRequire(repo + '/package.json'); const vite = await import(pathToFileURL(rq.resolve('vite')).href);
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1e9 });
const inMain = new Set(git('ls-tree', '-r', '--name-only', base, 'packages/').split('\n'));
let used = 0; const old = { name: 'old', enforce: 'pre', load(id) { const p = id.split('?')[0].replaceAll('\\', '/'); const r = p.startsWith(repo + '/') ? p.slice(repo.length + 1) : ''; if (!/^packages\/(core|react|octane)\/src\//.test(r) || r.includes('node_modules') || !inMain.has(r)) return null; used++; return git('show', base + ':' + r); } };
const text = fs.readFileSync(repo + '/tests/style-order/bundle.ts', 'utf8');
const bundle = async (name, src, plugins) => { globalThis.__extra = plugins; const f = repo + '/tests/style-order/zz-bench-bundle.ts';
  fs.writeFileSync(f, text.replace('plugins: [', 'plugins: [ ...(globalThis as any).__extra,')); try { return await (await import(pathToFileURL(f).href + '?' + Math.random())).bundle(name, src, {}); } finally { fs.rmSync(f); } };
const S = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { View } from '@bake-native/react';
const list = Array.from({ length: 1000 }, (_, i) => i); const One = (p) => <View style={p.make(p.v)}/>; const App = (p) => <View>{list.map((i) => <One key={i} v={p.v} make={p.make}/>)}</View>;
globalThis.mount = (box) => { const root = createRoot(box); return (make, v) => flushSync(() => root.render(<App make={make} v={v}/>)); };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { View } from '@bake-native/octane';
const list = Array.from({ length: 1000 }, (_, i) => i); function One(p) @{ <View style={p.make(p.v)}/> }
function App(p) @{ <View>@for (const i of list; key i) { <One v={p.v} make={p.make}/> }</View> }
globalThis.mount = (box) => { const root = createRoot(box); return (make, v) => flushSync(() => root.render(App, { make, v })); };` };
for (const name of ['react', 'octane']) for (const side of ['old', 'new']) { used = 0; fs.writeFileSync(`${out}/${side}-${name}.js`, await bundle(name, S[name], side === 'old' ? [old] : [])); console.log(side, name, 'files from ' + base + ':', used); }
