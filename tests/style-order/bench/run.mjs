// node tests/style-order/bench/run.mjs <react|octane> [pairs=12] : 1,000 views, one render per update.
// The number of pairs is fixed before the run; the order alternates; no pair is dropped. "control" is old against old.
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os';
const { chromium } = createRequire(import.meta.dirname + '/../../e2e/package.json')('playwright'); const PAIRS = Number(process.argv[3] ?? 12), dir = import.meta.dirname;
const ROWS = {
  number: (v) => ({ padding: 1 + (v % 7), width: 20 }), text: (v) => ({ padding: 1 + (v % 7) + '%', width: 20 }), flex: (v) => ({ flex: 1 + (v % 7), width: 20 }),
  other: (v) => ({ padding: 8, margin: 4, width: 20 + (v % 7) }),
  'number, side after': (v) => ({ padding: 1 + (v % 7), paddingTop: 4 }), 'side, number after': (v) => ({ paddingTop: 4, padding: 1 + (v % 7) }),
  'text, side after': (v) => ({ padding: 1 + (v % 7) + '%', paddingTop: 4 }), 'other, side after': (v) => ({ padding: 8, paddingTop: 4, width: 20 + (v % 7) }),
};
const browser = await chromium.launch(); const med = (v) => { const s = [...v].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };
async function one(side, name) { const page = await browser.newPage(); page.on('crash', () => { console.error('CRASH: the run does not count', side, name); process.exit(1); }); await page.setContent('<!doctype html><body>'); await page.addScriptTag({ type: 'module', content: fs.readFileSync(`${dir}/${side}-${name}.js`, 'utf8') }); await page.waitForFunction(() => globalThis.mount);
  const r = await page.evaluate((rows) => { const out = {}; for (const [k, src] of rows) { const make = (0, eval)('(' + src + ')'); const box = document.body.appendChild(document.createElement('div')); const show = mount(box); let v = 0; const t = [];
    for (; v < 40; v++) show(make, v); for (let i = 0; i < 40; i++) { const s = performance.now(); for (let j = 0; j < 3; j++) show(make, v++); t.push((performance.now() - s) / 3); } t.sort((a, b) => a - b); out[k] = t[20]; box.remove(); } return out; }, Object.entries(ROWS).map(([k, f]) => [k, f.toString()])); await page.close(); return r; }
console.log(os.cpus()[0].model, process.version, 'Chromium', browser.version(), PAIRS, 'pairs');
console.log('| Renderer | Row | control median | new/old median | lowest to highest pair | ms for 1,000 views, old to new |\n| --- | --- | --- | --- | --- | --- |');
for (const name of [process.argv[2]]) { const T = []; for (let i = 0; i < PAIRS; i++) { const order = i % 2 ? ['new', 'old', 'old2'] : ['old2', 'old', 'new']; const r = {}; for (const s of order) r[s] = await one(s.slice(0, 3), name); T.push(r); }
  for (const k of Object.keys(ROWS)) { const c = T.map((r) => r.old2[k] / r.old[k]), n = T.map((r) => r.new[k] / r.old[k]); console.log(`| ${name} | ${k} | ${med(c).toFixed(3)} | ${med(n).toFixed(3)} | ${Math.min(...n).toFixed(3)}–${Math.max(...n).toFixed(3)} | ${med(T.map((r) => r.old[k])).toFixed(2)} → ${med(T.map((r) => r.new[k])).toFixed(2)} |`); } }
await browser.close();
