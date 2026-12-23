// node tests/style-order/bench/count.mjs <react|octane> : exact counts per view, old against new.
import { createRequire } from 'node:module'; import fs from 'node:fs';
const { chromium } = createRequire(import.meta.dirname + '/../../e2e/package.json')('playwright'); const name = process.argv[2];
const ROWS = { number: '(v)=>({padding:1+(v%7),width:20})', flex: '(v)=>({flex:1+(v%7),width:20})', text: "(v)=>({padding:1+(v%7)+'%',width:20})", 'text, side after': "(v)=>({padding:1+(v%7)+'%',paddingTop:4})", 'number, side after': '(v)=>({padding:1+(v%7),paddingTop:4})', other: '(v)=>({padding:8,margin:4,width:20+(v%7)})' };
const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc --no-opt --no-maglev --no-sparkplug --semi-space-growth-factor=1 --min-semi-space-size=64 --max-semi-space-size=64'] });
const N = 1000, out = {};
for (const side of ['old', 'new']) for (const [row, make] of Object.entries(ROWS)) for (const phase of ['mount', 'update']) {
  const page = await browser.newPage(); await page.setContent('<!doctype html><body>'); await page.addScriptTag({ type: 'module', content: fs.readFileSync(`${import.meta.dirname}/${side}-${name}.js`, 'utf8') }); await page.waitForFunction(() => globalThis.mount);
  const cdp = await page.context().newCDPSession(page); await cdp.send('Profiler.enable');
  await page.evaluate(([m, warm]) => { globalThis.make = (0, eval)('(' + m + ')'); globalThis.show = mount(document.body.appendChild(document.createElement('div'))); if (warm) { for (let i = 0; i < 40; i++) show(make, i); } globalThis.v = warm ? 41 : 1; }, [make, phase === 'update']);
  const bytes = await page.evaluate(() => { gc(); const b = performance.memory.usedJSHeapSize; show(make, v++); return performance.memory.usedJSHeapSize - b; });
  if (phase === 'mount') await page.evaluate(() => { globalThis.show = mount(document.body.appendChild(document.createElement('div'))); });
  // The writes to elements: property sets, setProperty and setAttribute.
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true }); await page.evaluate(() => show(make, v++));
  const cov = (await cdp.send('Profiler.takePreciseCoverage')).result; const f = {};
  for (const s of cov) for (const fn of s.functions) if (fn.ranges[0].count) { const k = (fn.functionName || 'anon@' + fn.ranges[0].startOffset); f[k] = (f[k] ?? 0) + fn.ranges[0].count; }
  await cdp.send('Profiler.stopPreciseCoverage');
  const w = await page.evaluate(() => { const c = { set: 0, setProperty: 0, chars: 0 }; const P = CSSStyleDeclaration.prototype; const real = P.setProperty; P.setProperty = function (n, x) { c.setProperty++; c.chars += String(x).length; return real.apply(this, arguments); };
    const D = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style'); const made = new WeakMap(); Object.defineProperty(HTMLElement.prototype, 'style', { configurable: true, get() { const s = D.get.call(this); let p = made.get(s); if (!p) made.set(s, (p = new Proxy(s, { get: (t, k) => { const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; }, set: (t, k, x) => { c.set++; c.chars += String(x).length; t[k] = x; return true; } }))); return p; }, set(x) { D.set.call(this, x); } });
    show(make, v++); P.setProperty = real; Object.defineProperty(HTMLElement.prototype, 'style', D); return c; });
  const last = await page.evaluate(() => document.querySelector('body > div:last-child > * > *')?.getAttribute('style'));
  (out[row] ??= {})[side + ' ' + phase] = { calls: Object.values(f).reduce((a, b) => a + b, 0) / N, bytes: Math.round(bytes / N), writes: (w.set + w.setProperty) / N, chars: w.chars / N, last, f }; await page.close(); }
for (const [row, r] of Object.entries(out)) for (const p of ['mount', 'update']) { const [o, n] = [r['old ' + p], r['new ' + p]]; console.log(`\n${name} | ${row} | ${p}: calls ${o.calls.toFixed(1)} -> ${n.calls.toFixed(1)}, bytes ${o.bytes} -> ${n.bytes}, element writes ${o.writes} -> ${n.writes}, characters ${o.chars} -> ${n.chars}\n  ${o.last}  ->  ${n.last}`);
  const d = [...new Set([...Object.keys(o.f), ...Object.keys(n.f)])].map((k) => [k, (o.f[k] ?? 0) / N, (n.f[k] ?? 0) / N]).filter(([, a, b]) => Math.abs(a - b) >= 0.5); console.log('  ' + d.map(([k, a, b]) => `${k} ${a}->${b}`).join(', ')); }
await browser.close();
