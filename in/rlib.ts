// Review harness of #1720: head (web.ts, compare.ts) beside parent (web.par.ts, compare.par.ts).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import * as cp from './compare.par.ts';
import * as ch from './compare.ts';
import * as wp from './web.par.ts';
import * as wh from './web.ts';
export { cp, ch, wp, wh, PNG };
export const dir = mkdtempSync(join(tmpdir(), 'rv-'));
const face = (n: string, w: number) => `@font-face{font-family:B;font-weight:${w};src:url(data:font/ttf;base64,${readFileSync(new URL(`fonts/BakeParitySans-${n}.ttf`, import.meta.url)).toString('base64')})}`;
export const FACES = face('Regular', 400) + face('Bold', 700);
const launched = new Map<number, any>();
export const browserAt = (s: number) => { if (!launched.has(s)) launched.set(s, chromium.launch({ args: wh.chromiumArgs(s) })); return launched.get(s); };
export const done = async () => { for (const b of launched.values()) await (await b).close(); rmSync(dir, { recursive: true, force: true }); };
let id = 0;
export interface Opt { scale?: number; w?: number; h?: number; noText?: boolean; [k: string]: any }
export async function snap(web: any, html: string, { scale = 1, w = 600, h = 110, noText = true, head = '', ...o }: Opt = {}) {
  const site = join(dir, 's' + id++);
  mkdirSync(site);
  writeFileSync(join(site, 'index.html'), `<!doctype html><head><style>${FACES}</style>${head}</head><body style="margin:0;background:#fff"><div id="root">${html}</div></body>`);
  const f = (e: string) => site + e;
  const dump = await web.chromiumSnap({ webDir: site, width: w, height: h, scale, scheme: 'light', json: f('.json'), png: f('.png'), ...(noText ? { pngNoText: f('-n.png') } : {}), browser: await browserAt(scale), ...o });
  return { site, png: f('.png'), no: f('-n.png'), dump };
}
export const drop = (...s: any[]) => { for (const x of s) { rmSync(x.site, { recursive: true, force: true }); for (const e of ['.png', '-n.png', '-d.png', '.json', '-m.png']) rmSync(x.site + e, { force: true }); } };
/** A host lays the box where Chromium paints it: on whole device px. */
const painted = (q: any, s: number) => { if (q.transformed) return q.rect; const e = (v: number) => cp.snapEdge(v, s), [x, y, w, h] = q.rect; return [e(x), e(y), e(x + w) - e(x), e(y + h) - e(y)]; };
export const judge = (c: any, native: string, w: any, dump: any, platform = 'windows', allow = true) => {
  const host: any = { source: platform, viewport: dump.viewport, nodes: dump.nodes.map((q: any) => ({ ...q, rect: painted(q, dump.scale), role: q.text || q.ownText ? 'text' : 'view' })) };
  const t = allow ? c.textAA(native, w.png, w.no, dump.scale, host, dump, c.TEXT_AA[platform], { platform }) : undefined;
  const r = c.comparePixelsAttributed(native, w.png, w.site + '-d.png', dump.scale, host, dump, [], undefined, t);
  return { ok: r.ok, px: r.diffPixels, why: t?.failures?.flatMap((f: any) => f.why) ?? [] };
};
export const read = (f: string) => PNG.sync.read(readFileSync(f));
export const noted = (n: any, k = 'blurred') => { const s = new Set<number>(); if (!n[k]) return s; const [l, t, w, b] = n[k]; for (const [i, v] of inflateSync(Buffer.from(b, 'base64')).entries()) if (v) s.add((t + Math.floor(i / w)) * 1e5 + l + (i % w)); return s; };
/** `from` inside the device px areas, `to` elsewhere, in a new file. */
export function mix(out: string, from: string, to: string, pick: (x: number, y: number) => boolean) {
  const a = read(from), b = read(to);
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) if (pick(x, y)) a.data.copy(b.data, (y * b.width + x) * 4, (y * b.width + x) * 4, (y * b.width + x) * 4 + 4);
  writeFileSync(out, PNG.sync.write(b)); return out;
}
