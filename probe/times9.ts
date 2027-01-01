// Time of MEASURE and of chromiumSnap per screen: base, old and new by turns, medians.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import * as head from './web.ts';
import * as base from './web.base1720.ts';
const dir = mkdtempSync(join(process.env.AGENT_TMP!, 't1720-'));
const scale = 3, R = Number(process.env.R ?? 11);
const browser = await chromium.launch({ args: head.chromiumArgs(scale) });
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1].toFixed(1);
const webs = { base, new: head };
const row = (i: number) => `<div class="r"><div class="a"></div><div class="c"><p class="h">Row number ${i}</p><p class="s">Some words about it</p></div></div>`;
for (const nodes of [50, 1000])
  for (const kind of ['no blur', 'header blurs, nothing behind', 'header blurs over rows', 'dialog ::backdrop blurs the page', 'header blurs over dense rows, 40px']) {
    const site = join(dir, `${nodes}-${kind.replace(/\W/g, '')}`);
    mkdirSync(site);
    const b = kind.startsWith('header') ? 'backdrop-filter:blur(' + (kind.includes('40px') ? 40 : 20) + 'px)' : '';
    const over = kind.startsWith('header blurs over');
    const header = `<header style="position:fixed;left:0;top:0;width:100%;height:56px;z-index:9;background:rgba(249,249,249,.85);${b}"><p style="margin:0;padding:16px;font:600 17px/22px Arial">Title</p></header>`;
    const dialog = kind.startsWith('dialog') ? `<style>dialog::backdrop{background:rgba(0,0,0,.1);backdrop-filter:blur(4px)}</style><dialog style="width:240px;padding:16px;border:0"><p>Delete it?</p><button>Delete</button></dialog><script>document.querySelector('dialog').showModal()</script>` : '';
    writeFileSync(join(site, 'index.html'), `<!doctype html><style>body{margin:0;font:15px/20px Arial}.r{display:flex;gap:12px;padding:10px 16px;border-bottom:1px solid #eee}.a{width:40px;height:40px;border-radius:20px;background:#ccd}.c p{margin:0}.h{font-weight:600}.s{color:#666}</style><div id="root">${header}<main style="padding-top:${over ? 0 : 56}px">${Array.from({ length: Math.round((nodes - 3) / 5) }, (_, i) => row(i)).join('')}</main>${dialog}</div>`);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: scale });
    const pg = await ctx.newPage();
    await pg.goto('file://' + join(site, 'index.html'));
    const count = (await pg.evaluate(head.MEASURE)).nodes.length;
    const t: Record<string, number[]> = {}, c: Record<string, number[]> = {};
    for (const k of Object.keys(webs)) { t[k] = []; c[k] = []; }
    for (let i = 0; i < R * 3; i++) for (const [k, w] of Object.entries(webs)) { const s = performance.now(); await pg.evaluate(w.MEASURE); t[k].push(performance.now() - s); }
    await ctx.close();
    for (let i = 0; i < R; i++) for (const [k, w] of Object.entries(webs)) {
      const s = performance.now();
      await (w as any).chromiumSnap({ webDir: site, width: 390, height: 844, scale, scheme: 'light', json: join(dir, 'j'), png: join(dir, 'a.png'), pngNoText: join(dir, 'b.png'), browser });
      c[k].push(performance.now() - s);
    }
    console.log(`TIME ${count} nodes, ${kind}: MEASURE ms base ${med(t.base)} new ${med(t.new)}; chromiumSnap ms base ${med(c.base)} new ${med(c.new)}`);
  }
await browser.close();
rmSync(dir, { recursive: true, force: true });
