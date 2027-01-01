// What Escape does in an open `<dialog>` and in an open Modal of each renderer. Placed in tests/e2e/element-api.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';
const repo = resolve(import.meta.dirname, '../../..');
mkdirSync(join(repo, 'tests/e2e/.out'), { recursive: true });
const out = mkdtempSync(join(repo, 'tests/e2e/.out/escape-'));
const appOf = (renderer) => {
  const modal = (id, inside) => `<Modal visible={show.includes('${id}')} transparent={true} onRequestClose={() => { globalThis.asked('${id}'); if (!globalThis.stubborn) setShow((s) => s.replace('${id}', '')); }} onKeyDown={(e) => globalThis.heard('${id}', e)}>${inside}</Modal>`;
  const body = `<View>
    <Pressable nativeID="open" onPress={() => setShow(globalThis.what)}><Text>{'open'}</Text></Pressable>
    ${modal('O', `<Pressable nativeID="a"><Text>{'a'}</Text></Pressable><TextInput nativeID="t" accessibilityLabel="t" />${modal('I', `<Pressable nativeID="x"><Text>{'x'}</Text></Pressable>`)}`)}
  </View>`;
  const state = `const [show, setShow] = useState('');`;
  return `import { Modal, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import { useState } from '${renderer}';
export function App() ${renderer === 'react' ? `{\n${state}\nreturn (${body});\n}` : `@{\n${state}\n${body}\n}`}
`;
};
const DIALOG = `<!doctype html><button id="open" onclick="O.showModal(); if (what.includes('I')) I.showModal()">open</button>
<dialog id="O"><button id="a">a</button><input id="t"><dialog id="I"><button id="x">x</button></dialog></dialog>
<script>for (const d of [O, I]) { d.onkeydown = (e) => heard(d.id, e);
  d.oncancel = (e) => { if (e.target !== d) return; asked(d.id + (e.cancelable ? '' : ' not cancelable')); if (stubborn) e.preventDefault(); }; }</script>`;
const sites = {};
for (const renderer of ['octane', 'react']) {
  const root = join(out, renderer);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), appOf(renderer));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: `escape-${renderer}`, private: true, type: 'module', dependencies: { [`@bake-native/${renderer}`]: 'workspace:*' } }));
  execFileSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'web', '--out', join(out, renderer + '-dist')], { cwd: repo, stdio: 'pipe' });
  sites[renderer] = await serve(join(out, renderer + '-dist/web'));
}
const browser = await chromium.launch();
console.log('Chromium', browser.version());
const ACTS = { nothing: '() => {}', prevents: '(e) => e.preventDefault()', stops: '(e) => e.stopPropagation()' };
const init = () => {
  globalThis.said = []; globalThis.stubborn = false; globalThis.what = 'O';
  globalThis.asked = (id) => said.push('close? ' + id);
  globalThis.heard = (at, e) => { if (e.key !== 'Escape') return; said.push(`${at} hears${e.defaultPrevented ? ' (canceled)' : ''}${e.isComposing ? ' (composing)' : ''}`); if (at === globalThis.place) act(e); };
  globalThis.calls = 0;
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, f, o) {
    return add.call(this ?? window, type, type === 'keydown' && typeof f === 'function' ? function (e) { if (e.key === 'Escape') calls++; return f.call(this, e); } : f, o);
  };
};
async function run(where, [what, from, at, act, presses = 1, more = '']) {
  const p = await browser.newPage();
  await p.addInitScript(init);
  if (where === 'dialog') { await p.goto(sites.octane.url); await p.setContent(DIALOG); } else await p.goto(sites[where].url);
  await p.evaluate(`what = '${what}'; stubborn = ${more.includes('stubborn')}; place = '${at}'; act = ${ACTS[act]};`);
  await p.locator('#open').click();
  await p.locator('#' + from).waitFor();
  await p.locator('#' + from).focus();
  await p.evaluate((from) => {
    const on = (t, id, o) => t.addEventListener('keydown', (e) => heard(id, e), o);
    on(document.getElementById(from), from); on(document, 'document'); on(document, 'document capture', true);
    calls = 0;
  }, from);
  if (more.includes('composing')) {
    const input = await p.context().newCDPSession(p);
    await input.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  }
  const steps = [];
  for (let i = 0; i < presses; i++) {
    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);
    steps.push(await p.evaluate(() => {
      const open = (id) => { const el = document.getElementById(id); return !!el && el.getClientRects().length > 0; };
      const r = `[${said.splice(0).join(', ')}] open: ${(open('a') ? 'O' : '') + (open('x') ? 'I' : '') || '-'}, listener calls ${calls - 3}`;
      calls = 0; return r;
    }).catch((e) => 'error ' + e.message));
  }
  const text = more.includes('composing') && (await p.locator('#t').inputValue().catch(() => 'gone'));
  await p.close();
  return steps.join(' THEN ') + (text === false ? '' : ` text '${text}'`);
}
const ROWS = [
  ['O', 'a', 'none', 'nothing', 2],
  ['O', 'a', 'a', 'prevents', 2],
  ['O', 'a', 'O', 'prevents', 2],
  ['O', 'a', 'document', 'prevents', 2],
  ['O', 'a', 'document capture', 'prevents', 1],
  ['O', 'a', 'a', 'stops', 1],
  ['O', 'a', 'O', 'stops', 1],
  ['O', 'a', 'none', 'nothing', 3, 'stubborn'],
  ['OI', 'x', 'none', 'nothing', 2],
  ['OI', 'x', 'I', 'prevents', 2],
  ['OI', 'x', 'O', 'prevents', 2],
  ['OI', 'x', 'I', 'stops', 2],
  ['O', 't', 'none', 'nothing', 2, 'composing'],
  ['O', 't', 'O', 'prevents', 2, 'composing'],
];
for (const row of ROWS) {
  console.log('\n== ' + row.join(' | '));
  for (const where of ['dialog', 'octane', 'react']) console.log(where.padEnd(7), await run(where, row).catch((e) => 'FAILED ' + e.message.split('\n')[0]));
}
await browser.close();
for (const s of Object.values(sites)) await s.close();
