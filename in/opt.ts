// `blurredText: false` (the Android WebView reference): dump, pictures and number of captures as at the parent, page untouched.
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { browserAt, dir, done, FACES, wh, wp } from './rlib.ts';
const html = `<!doctype html><style>${FACES}</style><body style="margin:0"><div id="root"><div style="position:relative;height:110px"><p style="margin:0;font:18px/26px B">Words behind the panel</p><div style="position:absolute;inset:0;backdrop-filter:blur(2px)!important"></div></div></div>`;
const f = join(dir, 'o.html'); writeFileSync(f, html); const out: any[] = [];
for (const [name, web, o] of [['parent', wp, {}], ['head, false', wh, { blurredText: false }], ['head, default', wh, {}]] as any[]) { const page = await (await browserAt(2)).newPage({ viewport: { width: 400, height: 110 }, deviceScaleFactor: 2 }); let n = 0; const b = join(dir, 'o' + out.length);
  await web.snapPage({ png: b + '.png', pngNoText: b + '-n.png', json: b + '.json', ...o }, page, `file://${f}`, 'x', (path: string) => (n++, page.screenshot({ path, scale: 'device' })));
  out.push({ name, n, attr: await page.evaluate(() => document.querySelector('#root > div > div').getAttribute('style')), files: ['.json', '.png', '-n.png'].map((e) => readFileSync(b + e)) }); await page.close(); }
for (const x of out) console.log('OPT', x.name, '| captures', x.n, '| same files as the parent', x.files.map((v: Buffer, i: number) => v.equals(out[0].files[i])).join(), '| style', x.attr); await done();
