// Wrong letters under a blur, and text on the panel moved by 0.2px: the real base against the third version. FONT, SCALE, PART.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import * as cb from './compare.base1720.ts';
import * as cn from './compare.ts';
import * as head from './web.ts';
import * as base from './web.base1720.ts';
const SCALE = Number(process.env.SCALE ?? 1), FONT = process.env.FONT ?? 'Arial';
const dir = mkdtempSync(join(process.env.AGENT_TMP!, 'ink-'));
const browser = await chromium.launch({ args: head.chromiumArgs(SCALE) });
let id = 0;
const snap = async (web: any, html: string, noText: boolean) => {
  const s = join(dir, 's' + id++); mkdirSync(s);
  writeFileSync(join(s, 'index.html'), `<!doctype html><body style="margin:0;background:white"><div id="root"><div style="position:relative;height:100px">${html}</div></div></body>`);
  const dump = await web.chromiumSnap({ webDir: s, width: 600, height: 100, scale: SCALE, scheme: 'light', json: s + '.json', png: s + '.png', ...(noText ? { pngNoText: s + '-n.png' } : {}), browser });
  return { png: s + '.png', no: s + '-n.png', dump };
};
const judge = (c: any, native: string, w: any, dump: any, allow = true) => {
  const host: any = { source: 'windows', viewport: [600, 100], nodes: dump.nodes.map((q: any) => ({ ...q, role: q.text ? 'text' : 'view' })) };
  const t = c.textAA(native, w.png, w.no, SCALE, host, dump, c.TEXT_AA.windows, { platform: 'windows' });
  return c.comparePixelsAttributed(native, w.png, native + '.d.png', SCALE, host, dump, [], undefined, allow ? t : undefined).ok;
};
const diff = (a: string, b: string) => {
  const [x, y] = [a, b].map((f) => PNG.sync.read(readFileSync(f)).data); let max = 0, over = 0;
  for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (d > max) max = d; if (d > 12) over++; }
  return [max, over];
};
const jobs: any[] = [];
for (const blur of [2, 6, 12, 20, 40]) for (const size of [12, 18, 32]) for (const weight of [400, 700]) for (const tint of ['255,255,255', '0,0,0']) for (const alpha of [0.2, 0.4, 0.8]) for (const [color, wrong] of [['#1d1d1f', '#cc0000'], ['#808080', '#1d1d1f'], ['#cc0000', '#666666']]) jobs.push({ blur, size, weight, tint, alpha, color, wrong });
if (process.env.THIN) { const k = Number(process.env.THIN); jobs.splice(0, 999, ...jobs.filter((_, i) => i % k === 0)); }
const rows: any[] = []; let baseDiffer = 0;
const page = (j: any, color = j.color, left = 10) => `<p style="margin:0;position:absolute;left:${left}px;top:20px;color:${color};white-space:nowrap;font:${j.weight} ${j.size}px/${Math.round(j.size * 1.4)}px ${FONT}">Text behind a panel that blurs</p><div style="position:absolute;inset:0;background:rgba(${j.tint},${j.alpha});backdrop-filter:blur(${j.blur}px)"></div>`;
const total = jobs.length;
const clean = (d: any) => JSON.stringify({ ...d, nodes: d.nodes.map(({ blurred: _, letters: __, ...n }: any) => n) });
// A title on a panel, over rows that the panel blurs.
const titled = (j: any, m: number) => [0, 25, 50].map((y) => `<p style="margin:0;position:absolute;left:10px;top:${y}px;color:#1d1d1f;white-space:nowrap;font:18px/25px ${FONT}">A row of a list, with words in it</p>`).join('') + `<div style="position:absolute;inset:0;background:rgba(${j.tint},${j.alpha});backdrop-filter:blur(${j.blur}px)"><p style="margin:0;position:absolute;left:${10 + m}px;top:20px;color:${j.color};white-space:nowrap;font:${j.weight} ${j.size}px/${Math.round(j.size * 1.4)}px ${FONT}">Text on a panel that blurs</p></div>`;
const titles = process.env.TITLES === '1';
async function work() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const html = titles ? titled(j, 0) : page(j);
    const w = await snap(head, html, true), b = await snap(base, html, true);
    if (clean(w.dump) !== JSON.stringify(b.dump)) baseDiffer++;
    const natives: [string, string][] = [['same', w.png]];
    if (titles) { for (const m of [0.1, 0.2]) natives.push([`panel text moved ${m}`, (await snap(base, titled(j, m), false)).png]); }
    else {
      natives.push(['missing', w.no]);
      for (const by of [2, 5, 10]) natives.push([`moved ${by}`, (await snap(base, page(j, j.color, 10 + by), false)).png]);
      natives.push(['colour', (await snap(base, page(j, j.wrong), false)).png]);
    }
    for (const [kind, png] of natives) { const [max, over] = diff(png, w.png); rows.push({ ...j, kind, base: judge(cb, png, w, b.dump), new: judge(cn, png, w, w.dump), plain: judge(cn, png, w, w.dump, false), max, over, noted: w.dump.nodes.filter((n: any) => n.blurred).length, panel: !!w.dump.nodes.find((n: any) => n.text?.startsWith('Text on a panel'))?.blurred }); }
  }
}
await Promise.all([work(), work(), work(), work(), work()]);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(rows));
console.log(titles ? 'TITLES' : 'MATRIX', FONT, SCALE + 'x', 'pages', total, 'dumps that differ from the base', baseDiffer, 'texts noted', rows.filter((r) => r.kind === 'same').reduce((a, r) => a + r.noted, 0), titles ? 'titles noted ' + rows.filter((r) => r.kind === 'same' && r.panel).length : '');
for (const k of [...new Set(rows.map((r) => r.kind))]) { const a = rows.filter((r) => r.kind === k), n = (f: any) => a.filter(f).length; console.log(`  ${k}: ${a.length} pictures; fail base/new ${n((r: any) => !r.base)}/${n((r: any) => !r.new)}; base fails and new passes ${n((r: any) => !r.base && r.new)}; base passes and new fails ${n((r: any) => r.base && !r.new)}; over 12 levels and passed base/new ${n((r: any) => r.max > 12 && r.base)}/${n((r: any) => r.max > 12 && r.new)}; fail without the allowance ${n((r: any) => !r.plain)}`); }
await browser.close(); rmSync(dir, { recursive: true, force: true });
