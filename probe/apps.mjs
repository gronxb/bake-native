// The same questions in real React and Octane apps, built from the parent and from the head, beside a `<dialog>`.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import * as pw from 'playwright';
import { rnd } from './lib.mjs';
const engine = process.argv[2], seed = Number(process.argv[3]), count = Number(process.argv[4]);
const MIX = { a: 'button', b: 'input', c: 'button', d: 'area', e: 'button' };
const RANKS = { p: 0, q: 2, r: 0, s: 1, t: 2 };
const source = (renderer) => {
  const react = renderer === 'react';
  const when = (t, yes) => (react ? `{${t} ? ${yes} : null}` : `@if (${t}) {${yes}}`);
  const mix = Object.entries(MIX).map(([id, k]) => when(`gone.${id} !== 'removed'`, k === 'button'
    ? `<Pressable nativeID="${id}" disabled={gone.${id} === 'disabled'} style={gone.${id} === 'hidden' ? { display: 'none' } : {}} onKeyDown={(e) => globalThis.heard('control', e)}><Text>{'${id}'}</Text></Pressable>`
    : `<TextInput nativeID="${id}" accessibilityLabel="${id}" ${k === 'area' ? 'multiline={true}' : ''} editable={gone.${id} !== 'disabled'} style={gone.${id} === 'hidden' ? { display: 'none' } : {}} onKeyDown={(e) => globalThis.heard('control', e)} />`)).join('\n');
  const ranks = Object.entries(RANKS).map(([id, r]) => when(`gone.${id} !== 'removed'`, `<Pressable nativeID="${id}" ${r ? `tabIndex={${r}}` : ''} disabled={gone.${id} === 'disabled'} style={gone.${id} === 'hidden' ? { display: 'none' } : {}} onKeyDown={(e) => globalThis.heard('control', e)}><Text>{'${id}'}</Text></Pressable>`)).join('\n');
  const two = ['x', 'y', 'z'].map((id) => when(`gone.${id} !== 'removed'`, `<Pressable nativeID="${id}" disabled={gone.${id} === 'disabled'} style={gone.${id} === 'hidden' ? { display: 'none' } : {}} onKeyDown={(e) => globalThis.heard('control', e)}><Text>{'${id}'}</Text></Pressable>`)).join('\n');
  const modal = (t, inside) => `<Modal visible={${t}} transparent={true} onKeyDown={(e) => globalThis.heard('modal', e)}>${inside}</Modal>`;
  const body = `<View>
    <Pressable nativeID="open"><Text>{'open'}</Text></Pressable>
    ${modal("show === 'mix' || show === 'two'", mix + modal("show === 'two'", two))}
    ${modal("show === 'ranks'", ranks)}
    ${modal("show === 'list'", `<TextInput nativeID="l0" accessibilityLabel="l0" /><List data={rows} itemHeight={40} keyExtractor={(row) => 'r' + row} style={{ height: 200 }} renderItem={({ item }) => <TextInput nativeID={'r' + item} accessibilityLabel={'r' + item} style={{ height: 30 }} />} /><TextInput nativeID="l1" accessibilityLabel="l1" />`)}
  </View>`;
  const state = `const [show, setShow] = useState('');
  const [gone, setGone] = useState({});
  useEffect(() => { Object.assign(globalThis, { setShow, setGone }); }, []);`;
  return `${react ? '// @ts-nocheck\n' : ''}import { List, Modal, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
const rows = Array.from({ length: 200 }, (_, i) => i);
export function App() ${react ? `{${state}\n  return (${body});\n}` : `@{${state}\n${body}\n}`}
`;
};
const el = (id, k, r) => (k === 'input' ? `<input id="${id}">` : k === 'area' ? `<textarea id="${id}"></textarea>` : `<button id="${id}"${r ? ` tabindex="${r}"` : ''}>${id}</button>`);
const DIALOG = `<!doctype html><button id="open">open</button>
<dialog id="mix">${Object.entries(MIX).map(([i, k]) => el(i, k)).join('')}<dialog id="two">${['x', 'y', 'z'].map((i) => el(i)).join('')}</dialog></dialog>
<dialog id="ranks">${Object.entries(RANKS).map(([i, r]) => el(i, 'button', r)).join('')}</dialog>
<dialog id="list">${el('l0', 'input')}<div style="height:200px;overflow:auto">${Array.from({ length: 200 }, (_, i) => `<div style="height:40px">${el('r' + i, 'input')}</div>`).join('')}</div>${el('l1', 'input')}</dialog>
<script>
const $ = (x) => document.getElementById(x);
globalThis.setShow = (x) => { for (const d of [...document.querySelectorAll('dialog')].reverse()) d.close(); if (x === 'two') $('mix').showModal(); if (x) $(x).showModal(); };
globalThis.setGone = (g) => { for (const [id, how] of Object.entries(g)) { const e = $(id); if (!e) continue; if (how === 'removed') e.remove(); if (how === 'disabled') e.disabled = true; if (how === 'hidden') e.style.display = 'none'; } };
for (const d of document.querySelectorAll('dialog')) d.addEventListener('keydown', (e) => e.target.closest('dialog') === d && heard('modal', e));
for (const c of document.querySelectorAll('dialog button, dialog input, dialog textarea')) c.addEventListener('keydown', (e) => heard('control', e));
</script>`;
const urls = {}, servers = [];
const builds = [];
for (const [v, repo] of [['parent', process.env.PARENT_DIR], ['head', process.env.HEAD_DIR]])
  for (const renderer of ['react', 'octane']) {
    const root = join(repo, 'tests/e2e/.out/rev', renderer);
    rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), source(renderer));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: `rev-${renderer}`, private: true, type: 'module', dependencies: { [`@bake-native/${renderer}`]: 'workspace:*' } }));
    builds.push(new Promise((done, fail) => {
      const c = spawn(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'web'], { cwd: repo });
      let out = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
      c.on('exit', (code) => (code ? fail(new Error(`${v} ${renderer}: ${out.slice(-3000)}`)) : done()));
    }));
    const dir = join(root, 'dist/web');
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
    const server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname, file = resolve(dir, '.' + (path.endsWith('/') ? path + 'index.html' : path));
      try { if (!file.startsWith(dir + sep)) throw 0; res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file)); } catch { res.writeHead(404).end(); }
    });
    await new Promise((d) => server.listen(0, '127.0.0.1', d)); servers.push(server);
    urls[`${v} ${renderer}`] = `http://127.0.0.1:${server.address().port}/`;
  }
await Promise.all(builds);
const browser = await pw[engine].launch();
const WHERE = ['dialog', 'parent react', 'head react', 'parent octane', 'head octane'];
const errors = {};
async function run(where, s) {
  const p = await browser.newPage({ viewport: { width: 500, height: 800 } });
  p.on('pageerror', (e) => (errors[where] ??= []).push(e.message));
  try {
    if (where === 'dialog') await p.setContent(DIALOG); else { await p.goto(urls[where]); await p.waitForFunction(() => 'setShow' in globalThis); }
    await p.evaluate((s) => {
      globalThis.armed = false; globalThis.heard = () => {};
      const h = s.handler; let done = false;
      globalThis.said = [];
      const go = (e) => {
        if (!armed || done || e.key !== 'Tab') return; done = true;
        said.push(`Tab at ${document.activeElement.id}${e.defaultPrevented ? ' canceled' : ''}`);
        const id = document.activeElement.id;
        for (const [name, x] of h.acts) {
          if (name === 'prevent') e.preventDefault(); if (name === 'stop') e.stopPropagation(); if (name === 'focus') document.getElementById(x)?.focus();
          if (name === 'blur') document.getElementById(id).blur(); if (['removed', 'disabled', 'hidden'].includes(name)) setGone({ [id]: name });
          if (name === 'from c to a' && id === 'c') { e.preventDefault(); document.getElementById('a').focus(); }
        }
      };
      if (h) { if (h.at === 'control' || h.at === 'modal') globalThis.heard = (at, e) => at === h.at && go(e); else (h.at === 'document' ? document : window).addEventListener('keydown', go, h.cap); }
      setShow(s.show);
    }, s);
    await p.locator('#' + (s.show === 'list' ? 'l0' : s.from)).waitFor();
    if (s.show === 'list' && where !== 'dialog') { await p.evaluate(() => (document.querySelector('[data-bake-virtual]').scrollTop = 1600)); await p.locator('#r40').waitFor(); await p.waitForTimeout(80); }
    await p.evaluate((id) => document.getElementById(id).focus({ preventScroll: true }), s.from);
    await p.evaluate(() => { armed = true; addEventListener('focusin', (e) => said.push(e.target.id || e.target.localName), true); });
    const at = [];
    let said;
    for (let i = 0; i < 2; i++) { await p.keyboard.press(s.key); if (!i) said = await p.evaluate(() => said.splice(0)); at.push(await p.evaluate(() => document.activeElement.id || document.activeElement.localName)); }
    return { at, said };
  } finally { await p.close(); }
}
const ok = (ref, x, s) => x.at[0] === ref.at[0] || (ref.at[0] === 'body' && !s.handler?.acts.some(([n]) => n === 'prevent') && x.at[0] === ref.at[1]);
const text = (s) => `${s.show} ${s.key} on ${s.from} ${s.handler ? `${s.handler.at}${s.handler.cap ? '!' : ''}: ${s.handler.acts.map((a) => a.join(' ')).join(', ')}` : 'nothing'}`;
const attrs = {}; for (const w of WHERE) { const p = await browser.newPage(); if (w === 'dialog') await p.setContent(DIALOG.replace('<script>', '<script>globalThis.heard=()=>{};')); else await p.goto(urls[w]); await p.waitForFunction(() => 'setShow' in globalThis); await p.evaluate(() => setShow('ranks')); await p.locator('#p').waitFor(); attrs[w] = await p.evaluate(() => ['p', 'q', 'r', 's', 't'].map((x) => document.getElementById(x).tabIndex).join()); await p.close(); } console.log('RANKS ' + JSON.stringify(attrs));
const table = [];
const acts = { nothing: null, prevent: [['prevent']], 'prevent, focus c': [['prevent'], ['focus', 'c']], 'focus b': [['focus', 'b']] };
for (const [n, a] of Object.entries(acts)) for (const at of a ? ['control', 'modal', 'document', 'window'] : ['modal']) table.push({ show: 'mix', from: 'a', key: 'Tab', handler: a && { at, acts: a } });
for (const from of ['b', 'c']) table.push({ show: 'mix', from, key: 'Tab', handler: { at: 'document', acts: [['from c to a']] } });
for (const act of ['removed', 'hidden', 'disabled', 'blur', 'stop', 'nothing']) for (const from of 'abcde') for (const key of ['Tab', 'Shift+Tab']) table.push({ show: 'mix', from, key, handler: { at: 'control', acts: [[act]] } });
for (const from of 'pqrst') for (const key of ['Tab', 'Shift+Tab']) for (const act of ['nothing', 'prevent', 'stop', 'removed']) table.push({ show: 'ranks', from, key, handler: { at: 'modal', acts: [[act]] } });
for (const from of 'xyz') for (const key of ['Tab', 'Shift+Tab']) for (const act of ['nothing', 'prevent', 'stop', 'blur']) table.push({ show: 'two', from, key, handler: { at: 'modal', acts: [[act]] } });
for (const from of ['r40', 'r43', 'r46']) for (const key of ['Tab', 'Shift+Tab']) for (const act of ['nothing', 'prevent', 'stop', 'blur']) table.push({ show: 'list', from, key, handler: { at: 'document', acts: [[act]] } });
const r = rnd(seed), pick = (xs) => xs[Math.floor(r() * xs.length)];
const random = Array.from({ length: count }, () => {
  const show = pick(['mix', 'mix', 'ranks', 'two']);
  const ids = show === 'mix' ? [...'abcde'] : show === 'ranks' ? [...'pqrst'] : [...'xyz'];
  return { show, from: pick(ids), key: pick(['Tab', 'Shift+Tab']), handler: { at: pick(['control', 'modal', 'document', 'window']), cap: r() < 0.3, acts: Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick([['removed'], ['disabled'], ['hidden'], ['blur'], ['prevent'], ['stop'], ['focus', pick(ids)], ['focus', pick(ids)]])) } };
});
const total = {};
const add = (k) => (total[k] = (total[k] ?? 0) + 1);
const all = [...table.map((s) => ['table', s]), ...random.map((s) => ['random', s])];
const lines = [];
await Promise.all(Array.from({ length: 4 }, async (_, w) => {
  for (let i = w; i < all.length; i += 4) {
    const [kind, s] = all[i];
    const res = Object.fromEntries(await Promise.all(WHERE.map(async (x) => [x, await run(x, s)])));
    for (const renderer of ['react', 'octane']) {
      const o = ok(res.dialog, res[`parent ${renderer}`], s), n = ok(res.dialog, res[`head ${renderer}`], s);
      add(`${kind} ${renderer} screens`); if (o) add(`${kind} ${renderer} parent right`); if (n) add(`${kind} ${renderer} head right`);
      const same1 = JSON.stringify(res.dialog.said) === JSON.stringify(res[`head ${renderer}`].said);
      if (same1) add(`${kind} ${renderer} head same focus events`);
      const mark = o && !n ? 'WORSE' : !n ? 'both wrong' : !o ? 'better' : 'right';
      if (mark === 'WORSE') add(`${kind} ${renderer} worse`);
      if (kind === 'table' || mark === 'WORSE' || mark === 'both wrong') lines.push(`APP ${kind} ${renderer} | ${text(s)} | dialog ${res.dialog.at} [${res.dialog.said}] | parent ${res[`parent ${renderer}`].at} [${res[`parent ${renderer}`].said}] | head ${res[`head ${renderer}`].at} [${res[`head ${renderer}`].said}] | ${mark}`);
    }
  }
}));
console.log(lines.sort().join('\n'));
console.log(`APPTOTAL ${engine} ${JSON.stringify(total)} errors ${JSON.stringify(Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, [v.length, v[0]]])))}`);
await browser.close(); for (const s of servers) s.close();
if (!total['table react head right'] || !total['random octane head right']) process.exit(1);
