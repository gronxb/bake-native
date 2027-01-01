// chrome.mjs <dir> <playwright module> [executable]: what Chromium draws (pixels) and hits (elementsFromPoint).
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
const [dir, mod, exe] = process.argv.slice(2); const { chromium } = createRequire(import.meta.url)(mod);
const pages = JSON.parse(readFileSync(`${dir}/pages.json`)), res = Array(pages.length), workers = +(process.env.WORKERS ?? 3);
function pixels(png) {
  let at = 8, idat = [], w, h, ch;
  while (at < png.length) { const n = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8), d = png.subarray(at + 8, at + 8 + n); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = d[9] === 6 ? 4 : 3; if (d[8] !== 8 || ![2, 6].includes(d[9])) throw Error('png'); } if (type === 'IDAT') idat.push(d); at += n + 12; }
  const raw = inflateSync(Buffer.concat(idat)), st = w * ch, px = Buffer.alloc(st * h);
  for (let y = 0; y < h; y++) for (let x = 0, f = raw[y * (st + 1)]; x < st; x++) {
    const a = x >= ch ? px[y * st + x - ch] : 0, b = y ? px[(y - 1) * st + x] : 0, c = x >= ch && y ? px[(y - 1) * st + x - ch] : 0, pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
    px[y * st + x] = raw[y * (st + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
  }
  return (x, y) => [0, 1, 2].map((k) => px[y * st + x * ch + k]);
}
const browser = await chromium.launch({ executablePath: exe || undefined, args: ['--no-sandbox'] }); console.log('Chromium', browser.version());
let next = 0;
await Promise.all(Array.from({ length: workers }, async () => {
  const page = await browser.newPage({ viewport: { width: 240, height: 240 }, deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><style>body{margin:0}.v{display:flex;flex-direction:column;box-sizing:border-box}button{appearance:none;background:none;border:0;margin:0;padding:0;font:inherit;text-align:start}</style><body>');
  while (next < pages.length) {
    const i = next++, g = pages[i];
    const hits = await page.evaluate(({ nodes, qs, id }) => {
      document.body.replaceChildren(); const els = [];
      for (const [k, n] of nodes.entries()) {
        const up = els[n.parent] ?? document.body, real = n.role && !up.closest('button,a') && (id + k) % 2;
        const el = document.createElement(real ? (n.role === 'button' ? 'button' : 'a') : 'div');
        if (n.role && !real) el.setAttribute('role', n.role);
        el.className = 'v'; el.style.cssText = `${n.css};${n.web}${n.c ? `;background-color:${n.c === 't' ? 'rgb(255,0,0)' : 'rgb(0,255,0)'}` : ''}`; up.append(el); els.push(el);
      }
      return qs.map(([t, o, x, y]) => { const at = document.elementsFromPoint(x, y); return [at.indexOf(els[t]), at.indexOf(els[o]), els.indexOf(document.elementFromPoint(x, y))]; });
    }, { nodes: g.nodes, qs: g.qs, id: i });
    const px = pixels(await page.screenshot({ type: 'png' }));
    res[i] = g.qs.map(([, , x, y], k) => { const c = px(x, y); return [...hits[k], c[0] > c[1] ? 't' : c[1] > c[0] ? 'o' : '-']; });
  }
}));
await browser.close(); writeFileSync(`${dir}/chrome.json`, JSON.stringify(res)); console.log(res.length, 'pages');
