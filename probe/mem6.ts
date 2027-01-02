// Peak memory of this process and time of chromiumSnap on a large page, each version and page in its own process. WEB=base|head KIND=plain|header|dialog|many
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
const web = await import(process.env.WEB === 'base' ? './web.base1720.ts' : './web.ts');
const kind = process.env.KIND ?? 'header', rows = Number(process.env.ROWS ?? 1000);
const dir = mkdtempSync(join(process.env.TMPDIR!, 'mem-')); mkdirSync(join(dir, 's'));
const row = (i: number) => `<p style="margin:0;font:14px/20px Arial">Row ${i} with some words in it</p>`;
const bar = 'position:fixed;left:0;right:0;background:#fff8;backdrop-filter:blur(8px)';
const many = Array.from({ length: 20 }, (_, i) => `<div style="position:fixed;left:0;right:0;top:${i * 42}px;height:30px;background:#fff8;backdrop-filter:blur(4px)">Title ${i}</div>`).join('');
const over = { plain: '', header: `<div style="${bar};top:0;height:60px">Title</div>`, dialog: `<div style="${bar};top:0;bottom:0"><p>Dialog</p></div>`, many }[kind];
writeFileSync(join(dir, 's/index.html'), `<!doctype html><body style="margin:0;background:white"><div id="root">${Array.from({ length: rows }, (_, i) => row(i)).join('')}${over}</div></body>`);
const browser = await chromium.launch({ args: web.chromiumArgs(3) }); const before = process.resourceUsage().maxRSS, t = performance.now();
const d = await web.chromiumSnap({ webDir: join(dir, 's'), width: 390, height: 844, scale: 3, scheme: 'light', json: join(dir, 'a.json'), png: join(dir, 'a.png'), pngNoText: join(dir, 'n.png'), browser });
console.log(`MEM ${process.env.WEB} ${kind} rows ${rows}: ${Math.round(performance.now() - t)} ms, peak ${Math.round(process.resourceUsage().maxRSS / 1024)} MiB (before ${Math.round(before / 1024)}), noted ${d.nodes.filter((n: any) => n.blurred).length}`);
await browser.close();
