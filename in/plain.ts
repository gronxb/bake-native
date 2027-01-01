// Pages without a blur: dump and pictures byte for byte. Then: what the capture leaves in a page with a blur.
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { browserAt, dir, done, drop, FACES, snap, wh, wp } from './rlib.ts';
let s = Number(process.env.SEED ?? 5551) >>> 0;
const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; let x = s; x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; return (x >>> 0) / 2 ** 32; };
const one = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)], int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const text = () => `<p style="margin:0;position:absolute;left:${int(0, 300)}px;top:${int(0, 80)}px;color:${one(['#111', '#c22', '#fff'])};font:${int(11, 30)}px/1.4 B;${one(['', 'width:160px'])}">${one(['Order 1,204', 'glass river quick jumping', 'A longer text with many words in it <i>here</i>'])}</p>`;
const box = (d: number): string => `<div style="position:absolute;left:${int(-10, 300)}px;top:${int(0, 60)}px;width:${int(40, 400)}px;height:${int(20, 90)}px;${one(['', 'background:#fff6', 'background:#0003', 'opacity:.6'])};${one(['', '', 'filter:blur(2px)', 'backdrop-filter:saturate(2)', 'backdrop-filter:blur(0px)', 'backdrop-filter:brightness(.8)!important', 'backdrop-filter:none'])}">${d ? '' : text() + box(1)}</div>`;
const N = Number(process.env.N ?? 120), jobs = Array.from({ length: N }, (_, i) => ({ i, html: `<div style="position:relative;height:110px;overflow:hidden">${text()}${text()}${box(0)}${box(0)}${rnd() < 0.2 ? '<dialog style="width:90px;height:20px;padding:0">In it</dialog><script>document.currentScript.previousElementSibling.showModal()</script>' : ''}</div>` }));
let pages = 0, differ = 0;
await Promise.all(Array.from({ length: 3 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) { const o = { scale: [1, 1.25, 2, 3][j.i % 4] }; const h: any = await snap(wh, j.html, o), b: any = await snap(wp, j.html, o); pages++;
  const cl = (d: any) => JSON.stringify({ ...d, nodes: d.nodes.map(({ lettersRect: _a, otherLetters: _b, ...n }: any) => n) }); if (cl(h.dump) !== JSON.stringify(b.dump) || ['.png', '-n.png'].some((e) => !readFileSync(h.site + e).equals(readFileSync(b.site + e)))) { differ++; console.log('CASE plain', j.html); } drop(h, b); } }));
console.log('PLAIN', JSON.stringify({ pages, differ }));
const B = 'backdrop-filter:blur(2px)';
const left: [string, string, string][] = [
  ['rule', '', `<div style="position:absolute;inset:0;${B}"></div>`], ['inline important', '', `<div style="position:absolute;inset:0;${B}!important;color:red"></div>`],
  ['inline important var', ':root{--b:blur(2px)}', `<div style="position:absolute;inset:0;backdrop-filter:var(--b)!important"></div>`],
  ['inline important em', '', `<div style="position:absolute;inset:0;font-size:10px;backdrop-filter:blur(.2em)!important"></div>`],
  ['inline important inherit', '', `<div style="position:absolute;inset:0;${B}"><div style="position:absolute;inset:0;backdrop-filter:inherit!important"></div></div>`],
  ['inline important, spelling', '', `<div style="BACKDROP-FILTER:  blur( 2px )!important;position:absolute;inset:0"></div>`],
  ['layers', `@layer z,a;@layer a{#g{${B}!important}}@layer z{#g{${B}!important}}`, '<div id="g" style="position:absolute;inset:0"></div>'],
  ['before, backdrop', `#g::before{content:"";position:absolute;inset:0;${B}!important}dialog::backdrop{${B}}`, '<div id="g" style="position:absolute;inset:0"></div><dialog>d</dialog><script>document.querySelector("dialog").showModal()</script>'],
  ['no text at all', '', `<div style="position:absolute;inset:0;${B}!important"></div>`],
];
for (const [name, css, html] of left) {
  const out: string[] = [];
  for (const web of [wp, wh] as any[]) {
    const site = join(dir, `left-${name.replace(/\W/g, '')}-${out.length}`); mkdirSync(site);
    writeFileSync(join(site, 'i.html'), `<!doctype html><head><style>${FACES}${css}</style></head><body><div id="root">${name.startsWith('no') ? '' : '<p style="font:18px/26px B">Some words that lie below</p>'}${html}</div></body>`);
    const page = await (await browserAt(1)).newPage({ viewport: { width: 400, height: 110 } });
    await page.goto('about:blank');
    await page.addInitScript(() => addEventListener('load', () => ((globalThis as any).__in = document.documentElement.outerHTML)));
    await web.snapPage({ png: site + '.png', pngNoText: site + '-n.png', json: site + '.json' }, page, `file://${site}/i.html`, 'chromium');
    out.push(JSON.stringify(await page.evaluate(() => ({ same: (globalThis as any).__in === document.documentElement.outerHTML, html: document.documentElement.outerHTML.replace(/<style>[^]*?<\/style>/g, ''), sheets: document.styleSheets.length, filters: [...document.querySelectorAll('*')].map((e) => ['', '::before', '::backdrop'].map((p) => getComputedStyle(e, p).backdropFilter).join()).join(';') }))));
    await page.close();
  }
  console.log(out[0] === out[1] ? 'LEFT same  ' : 'LEFT DIFFERS', name, out[0] === out[1] ? '' : `\n  parent ${out[0]}\n  head   ${out[1]}`);
}
await done();
