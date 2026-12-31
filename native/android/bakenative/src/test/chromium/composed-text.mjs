// What React in Chromium does with a controlled field during a composition (#771). ComposedTextTest compares the
// Android field with it. composed-text.txt is the recording. To repeat it, from the repository root:
//   node native/android/bakenative/src/test/chromium/composed-text.mjs
// The keys are simulated: CDP Input.imeSetComposition (the whole syllable so far) and Input.insertText (commit).
// No real keyboard takes part, so this shows the field and its events, not what a keyboard does next.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'vite';
const root = resolve(import.meta.dirname, '../../../../../..');
const { chromium } = createRequire(join(root, 'tests/e2e/package.json'))('playwright');
const page_ = `
import { createElement as h, useState, useRef, useEffect } from 'react'; import { createRoot } from 'react-dom/client';
window.log = []; let previous = '';
function App() {
  const [value, set] = useState(''); const [, again] = useState(0); const ref = useRef(null);
  window.set = set; window.again = () => again((n) => n + 1);
  if (window.mode === 'slow') { const end = performance.now() + 80; while (performance.now() < end); }
  useEffect(() => { for (const t of ['compositionstart','compositionupdate','compositionend','input','change','blur','submit'])
    ref.current.addEventListener(t, (e) => log.push(t + ':' + (e.data ?? e.target.value ?? ''))); }, []);
  const onChange = (e) => { const v = e.target.value; log.push('onChange:' + v);
    if (mode === 'late-key') { const p = previous; previous = v; set(p); }
    else if (mode === 'late-10') setTimeout(() => set(v), 10);
    else if (mode === 'late-45') setTimeout(() => set(v), 45);
    else if (mode === 'free') return; else set(v); };
  return h('input', mode === 'free' ? { ref, onChange } : { ref, value, onChange });
}
window.start = (mode) => { window.mode = mode; createRoot(document.getElementById('root')).render(h(App)); };`;
const entry = join(root, 'composed-text-page.js');
const bundle = await build({
  root,
  configFile: false,
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'page', resolveId: (id) => (id === entry ? id : null), load: (id) => (id === entry ? page_ : null) }],
  build: { write: false, rollupOptions: { input: entry, output: { format: 'iife' } } },
});
const js = bundle.output[0].code;
const browser = await chromium.launch();
console.log('Chromium', browser.version(), 'React 19.3.1');
const word = [['c', 'ㅎ'], ['c', '하'], ['c', '한'], ['i', '한'], ['c', 'ㄱ'], ['c', '그'], ['c', '글'], ['i', '글']];
const latin = [['i', 'a'], ['i', 'b'], ['i', 'c']];
const steps = [
  ['plain useState', 'plain', word],
  ['plain, slow render 80 ms, keys not awaited', 'slow', word, true],
  ['set() one key late', 'late-key', word], ['set() one key late, Latin', 'late-key', latin],
  ['set() after 10 ms (before the next key)', 'late-10', word], ['set() after 10 ms, Latin', 'late-10', latin],
  ['set() after 45 ms (after the next key)', 'late-45', word], ['set() after 45 ms, Latin', 'late-45', latin],
  ['app sets the same value', 'plain', [['c', '하'], ['set', '하'], ['c', '한'], ['i', '한']]],
  ['re-render', 'plain', [['c', '하'], ['again'], ['c', '한'], ['i', '한']]],
  ['app sets an older value', 'plain', [['c', 'ㅎ'], ['c', '하'], ['set', 'ㅎ'], ['c', '한'], ['i', '한']]],
  ['app sets an older value, second syllable', 'plain', [['c', '한'], ['i', '한'], ['c', 'ㄱ'], ['c', '그'], ['set', '한ㄱ'], ['c', '글'], ['i', '글']]],
  ['app clears the field', 'plain', [['c', '한'], ['set', ''], ['c', 'ㄱ'], ['i', 'ㄱ']]],
  ['blur', 'plain', [['c', '하'], ['blur']]],
];
for (const [name, mode, list, fast] of steps) {
  const page = await browser.newPage(); await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: js });
  await page.evaluate((m) => window.start(m), mode); await page.waitForSelector('input');
  const cdp = await page.context().newCDPSession(page); await page.focus('input'); console.log('\n' + name);
  const show = async (label) => { const s = await page.evaluate(() => { const i = document.querySelector('input'); return [i.value, i.selectionStart, log.splice(0).join(' ')]; });
    console.log(`${`  ${label}`.padEnd(12)} "${s[0]}" caret=${s[1]} ${s[2]}`.trimEnd()); };
  for (const [op, arg] of list) {
    const sent = op === 'c' ? cdp.send('Input.imeSetComposition', { text: arg, selectionStart: arg.length, selectionEnd: arg.length })
      : op === 'i' ? cdp.send('Input.insertText', { text: arg })
      : op === 'set' ? page.evaluate((v) => window.set(v), arg)
      : op === 'again' ? page.evaluate(() => window.again()) : page.evaluate(() => document.activeElement.blur());
    if (fast) continue; await sent; await page.waitForTimeout(30); await show(`${op} ${arg ?? ''}`);
  }
  await page.waitForTimeout(fast ? 1500 : 100); await show('at the end'); await page.close();
}
await browser.close();
