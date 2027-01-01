import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { browserAt, ch, cp, dir, done, FACES, judge, snap, wh, wp } from './rlib.ts';
const row = (i: number, css = '') => `<div style="height:44px;position:relative"><p style="margin:0;font:16px/24px B;${css}">Row ${i} with some words</p></div>`;
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i)).join(''), B = (r: number) => `backdrop-filter:blur(${r}px)`;
const tile = (r: number, t: string) => `<div style="position:relative;width:300px;height:96px;background:#fff"><p style="margin:0;position:absolute;left:12px;top:10px;font:18px/26px B">${t}</p><div style="position:absolute;inset:0;background:#fff6;${r ? B(r) : ''}"><p style="margin:0;position:absolute;left:12px;top:62px;font:14px/20px B">On the panel</p></div></div>`;
const dense = Array.from({ length: 200 }, (_, i) => `<p style="margin:0;position:absolute;left:${(i % 5) * 75}px;top:${Math.floor(i / 5) * 20}px;font:12px/16px B">Cell ${i}</p>`).join('');
const cases: [string, string][] = [['no blur 23 rows', rows(23)], ['no blur 498 rows', rows(498)], ['header 23 rows', rows(23) + `<div style="position:fixed;inset:0 0 auto;height:90px;background:#fffb;${B(12)}"></div>`], ['header 498 rows', rows(498) + `<div style="position:fixed;inset:0 0 auto;height:90px;background:#fffb;${B(12)}"></div>`],
  ['page blurred by a layer, 23 rows', rows(23) + `<div style="position:fixed;inset:0;background:#0003;${B(4)}"></div>`], ['the new screen, by hand', tile(2, 'Behind a 2px blur') + tile(4, 'Behind 4px') + tile(2, 'Behind a dark blur') + tile(0, 'Behind a plain tint')], ['200 small texts, blur 24px', dense + `<div style="position:fixed;inset:0;background:#fff3;${B(24)}"></div>`]];
const b = await browserAt(3), med = (a: number[]) => Math.round(a.sort((x, y) => x - y)[a.length >> 1]);
for (const [name, html] of cases) { const t: any = { p: [], h: [] }, shots: any = {};
  for (let k = 0; k < 5; k++) for (const [key, web] of [['p', wp], ['h', wh]] as any[]) { const a = performance.now(); await snap(web, html, { scale: 3, w: 390, h: 844 }); t[key].push(performance.now() - a); }
  for (const [key, web] of [['p', wp], ['h', wh]] as any[]) { let n = 0; const page = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }); const f = join(dir, 'c.html'); writeFileSync(f, `<!doctype html><style>${FACES}</style><body style="margin:0"><div id="root">${html}</div>`); await web.snapPage({ png: f + '.png', pngNoText: f + '-n.png', json: f + '.json' }, page, `file://${f}`, 'c', (path: string) => (n++, page.screenshot({ path, scale: 'device' }))); shots[key] = n; await page.close(); }
  console.log('COST', name, `ms ${med(t.p)} -> ${med(t.h)}, captures ${shots.p} -> ${shots.h}`); }
const h: any = await snap(wh, cases[2][1], { scale: 3, w: 390, h: 844 }), c: any[] = [[], []]; for (let k = 0; k < 5; k++) for (const [i, m] of [cp, ch].entries()) { const a = performance.now(); judge(m, h.png, h, h.dump); c[i].push(performance.now() - a); }
console.log('COST compare', med(c[0]), '->', med(c[1])); await done();
