// Where Chromium draws an underline (text-decoration: underline, every other property auto),
// with the parity test face, at 1x, 2x and 3x: the device rows it fills, against the baseline.
// docs/design/text-underline.md holds the table and the rule it confirms.
//   node parity5/underline-probe.ts                              (from tests/e2e)
//   node parity5/underline-probe.ts line-through <Ahem.ttf>      the same for line-through, against the
//     rule read in Chromium's source. Ahem is fonts/Ahem.ttf of web-platform-tests; it is not in this repository.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const require = createRequire(join(process.cwd(), 'package.json'));
const { PNG } = require('pngjs');
const { chromium } = require('playwright');
const font = readFileSync(join(process.cwd(), 'parity5/fonts/BakeParitySans-Regular.ttf')).toString('base64');
const sizes = [10, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48];
const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--disable-lcd-text'] });
if (process.argv[2] === 'line-through') {
  await probeLineThrough(process.argv[3]);
  await browser.close();
  process.exit();
}
for (const scale of [1, 2, 3]) {
  const page = await browser.newPage({ viewport: { width: 400, height: 1400 }, deviceScaleFactor: scale });
  const rows = sizes
    .map(
      (s, i) =>
        `<div style="position:absolute;left:10px;top:${10 + i * 100.37}px;font-size:${s}px;line-height:normal"><span style="text-decoration:underline;text-decoration-color:#000;color:transparent">HHHHHHHHHH</span><span class="b" style="display:inline-block;width:1px;height:0"></span></div>`,
    )
    .join('');
  await page.setContent(
    `<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})} *{font-family:P;font-synthesis:none;margin:0} body{background:#fff}</style>${rows}`,
  );
  await page.evaluate(() => document.fonts.ready);
  const base = await page.evaluate(() =>
    [...document.querySelectorAll('.b')].map((b) => b.getBoundingClientRect().bottom),
  );
  const png = PNG.sync.read(await page.screenshot());
  const out = [];
  sizes.forEach((sz, i) => {
    const x = Math.round(30 * scale);
    let top = -1,
      bottom = -1,
      partial = [];
    for (let y = Math.round((10 + i * 100.37) * scale); y < Math.round((10 + i * 100.37 + 90) * scale); y++) {
      const v = 255 - png.data[(y * png.width + x) * 4];
      if (v > 0) {
        if (top < 0) top = y;
        bottom = y;
        partial.push(v);
      }
    }
    const bl = base[i] * scale;
    out.push(
      `${sz}px: baseline ${bl.toFixed(2)} dev, underline rows ${top}..${bottom} (offset ${(top - bl).toFixed(2)}, thick ${bottom - top + 1}) [${partial.join(',')}]`,
    );
  });
  console.log(`scale ${scale}\n  ` + out.join('\n  '));
  await page.close();
}
await browser.close();

type Font = { size: number; ascent: number };
type Line = Font & { color: string };
/** One piece of text: its box, its own font, and the font and colour of every element that strikes it, outermost first. */
type Piece = Font & { x: number; top: number; baseline: number; lines: Line[] };

/** Top and height in CSS px. `boxTop` is the top of the text's box; `font` is the font of the element that sets the line. */
function lineThrough(boxTop: number, font: Font): [number, number] {
  const thickness = Math.max(1, font.size / 10);
  return [Math.floor(boxTop + (2 * font.ascent) / 3 - thickness / 2 + 0.5), Math.max(1, Math.floor(thickness))];
}

async function probeLineThrough(ahemPath: string | undefined) {
  if (!ahemPath) throw new Error('usage: node parity5/underline-probe.ts line-through <Ahem.ttf>');
  const ahem = readFileSync(ahemPath).toString('base64');
  // Every element with a line-through starts with a text of its own: its ascent is read from that text.
  const strike = (color: string, size: number, inner: string) =>
    `<span data-line="${color}" style="font-size:${size}px;text-decoration:line-through;text-decoration-color:${color}">HHHH${inner}</span>`;
  const text = (size: number) => `<span style="font-size:${size}px">HHHH</span>`;
  const red = 'rgb(255, 0, 0)';
  const blue = 'rgb(0, 0, 255)';
  const cases: { name: string; html: string; style?: string }[] = [
    ...sizes.map((size) => ({ name: `sans ${size}px`, html: strike(red, size, '') })),
    ...sizes.map((size) => ({ name: `Ahem ${size}px`, html: strike(red, size, ''), style: 'font-family:A' })),
    { name: 'sans 16px, line-height 40px', html: strike(red, 16, ''), style: 'line-height:40px' },
    { name: 'parent 16px, child 32px', html: strike(red, 16, text(32)) },
    { name: 'parent 32px, child 16px', html: strike(red, 32, text(16)) },
    { name: 'parent 16px, child 32px, both struck', html: strike(red, 16, strike(blue, 32, '')) },
    { name: 'Ahem parent 16px, child 32px', html: strike(red, 16, text(32)), style: 'font-family:A' },
    // No text-decoration-color here: the line should have the colour of the element that sets it, not the child's.
    // The dots stay below the line.
    {
      name: 'parent red, child blue, 20px',
      html: `<span data-line="${red}" style="color:${red};font-size:20px;text-decoration:line-through">....<span style="color:${blue}">....</span></span>`,
    },
  ];
  // Three columns. Steps that are no whole pixels give each case another fraction: the two ways to round then part.
  const step = 100.37;
  const place = (i: number) => ({ left: 10 + (i % 3) * 260, top: 10 + Math.floor(i / 3) * step + (i % 3) * 0.29 });
  let differs = 0;
  for (const scale of [1, 2, 3]) {
    const page = await browser.newPage({
      viewport: { width: 800, height: Math.ceil(20 + Math.ceil(cases.length / 3) * step) },
      deviceScaleFactor: scale,
    });
    const rows = cases
      .map(
        ({ html, style }, i) =>
          `<div class="case" style="position:absolute;white-space:nowrap;left:${place(i).left}px;top:${place(i).top}px;line-height:normal;${style ?? ''}">${html}<span class="b" style="display:inline-block;width:1px;height:0"></span></div>`,
      )
      .join('');
    await page.setContent(
      `<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}@font-face{font-family:A;src:url(data:font/ttf;base64,${ahem})}body{font-family:P;font-synthesis:none;margin:0;background:#fff;color:transparent}</style>${rows}`,
    );
    await page.evaluate(() => document.fonts.ready);
    const loaded: string[] = await page.evaluate(() =>
      [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family),
    );
    if (loaded.length !== 2) throw new Error(`loaded only: ${loaded.join(', ') || 'no font'}`);
    const pieces: Piece[][] = await page.evaluate(() => {
      const read = (node: Node, baseline: number) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        const size = parseFloat(getComputedStyle(node.parentElement!).fontSize);
        return { x: box.x + box.width / 2, top: box.top, size, ascent: baseline - box.top };
      };
      return [...document.querySelectorAll('.case')].map((row) => {
        const baseline = row.querySelector('.b')!.getBoundingClientRect().bottom;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        const found = [];
        while (walker.nextNode()) {
          const lines = [];
          for (let e = walker.currentNode.parentElement; e && e !== row; e = e.parentElement) {
            const color = e.getAttribute('data-line');
            if (color) lines.unshift({ ...read(e.firstChild!, baseline), color });
          }
          found.push({ ...read(walker.currentNode, baseline), baseline, lines });
        }
        return found;
      });
    });
    const png = PNG.sync.read(await page.screenshot());
    /** The rows of `color` in the column `x`, in device px: `[first, last]`, or null when there are none. */
    const inkOf = (x: number, from: number, to: number, color: string): [number, number] | null => {
      let ink: [number, number] | null = null;
      for (let y = Math.max(0, Math.round(from * scale)); y < Math.min(png.height, Math.round(to * scale)); y++) {
        const at = (y * png.width + Math.round(x * scale)) * 4;
        if (`rgb(${png.data[at]}, ${png.data[at + 1]}, ${png.data[at + 2]})` === color) ink = [ink ? ink[0] : y, y];
      }
      return ink;
    };
    console.log(`scale ${scale} (device px)`);
    cases.forEach(({ name }, i) => {
      for (const piece of pieces[i]) {
        const dots = name.startsWith('parent red');
        const from = place(i).top - 5;
        const to = dots ? piece.baseline - piece.size / 5 : from + step - 5;
        for (const line of piece.lines) {
          const ink = inkOf(piece.x, from, to, line.color);
          const rows = (boxTop: number, of: Font) => {
            const [top, height] = lineThrough(boxTop, of);
            return `${top * scale}..${(top + height) * scale - 1}`;
          };
          const got = ink ? `${ink[0]}..${ink[1]}` : 'none';
          // Chromium's source rounds the top of the line's box before it paints the text and its lines.
          const rule = rows(Math.round(piece.top), line);
          if (got !== rule) differs++;
          console.log(
            `  ${name} | text ${piece.size}px, line of ${line.size}px ${line.color} | ascent ${line.ascent.toFixed(2)}, baseline ${(piece.baseline * scale).toFixed(2)}` +
              ` | rows ${got} | rule ${rule} ${got === rule ? 'ok' : 'DIFFERS'} | box top not rounded ${rows(piece.top, line)} | the text's own font ${rows(Math.round(piece.top), piece)}`,
          );
        }
      }
    });
    await page.close();
  }
  console.log(`line-through: ${differs} differ from the rule`);
  if (differs > 0) process.exitCode = 1;
}
