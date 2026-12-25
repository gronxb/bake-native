// The corners of Chromium's `outline: auto` ring, against a model of what the desktop host draws:
//   node tests/e2e/parity5/ring-corner-probe.ts
// The model is GPUI's quad shader for a border of one width: the white halo first, the blue ring over it. "now" is
// `ua_focus_ring_strokes` (radius r+2, width 1). "halo r+k" gives the halo another outer radius and a width of 2, so
// that it goes on under the blue ring. The blue ring stays as it is: outer radius r+1, width 2.
// A cell is the largest channel difference / pixels off by more than 16 / sum, over the top-left quarter of a 40px box.
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const { PNG } = createRequire(import.meta.url)('pngjs');
const ARGS = ['--force-color-profile=srgb', '--disable-lcd-text', '--hide-scrollbars', '--disable-partial-raster'];
const BLUE = [0, 95, 204];
const WHITE = [255, 255, 255];
const SIZE = 40;
const AT = 10;

type Color = readonly number[];
const over = (below: Color, color: Color, alpha: number) => below.map((v, i) => v * (1 - alpha) + color[i] * alpha);

/** Signed distance to a square of half size `h` with corner radius `r`. */
function distance(x: number, y: number, h: number, r: number): number {
  const cx = Math.abs(x) - h + r;
  const cy = Math.abs(y) - h + r;
  if (r === 0) return Math.max(cx, cy);
  return Math.hypot(Math.max(0, cx), Math.max(0, cy)) + Math.min(0, Math.max(cx, cy)) - r;
}

/** GPUI's coverage of a border of width `w` in that square. */
function border(x: number, y: number, h: number, r: number, w: number): number {
  const outer = distance(x, y, h, r);
  const straightX = Math.abs(x) - h + w;
  const straightY = Math.abs(y) - h + w;
  let inner = -(outer + w);
  if (Math.abs(x) - h + r <= 0 || Math.abs(y) - h + r <= 0) inner = -Math.max(straightX, straightY);
  else if (straightX > 0 || straightY > 0) inner = -1;
  return Math.min(1, Math.max(0, 0.5 - Math.max(inner, outer)));
}

for (const scale of [1, 2, 3]) {
  const args = scale === 1 ? ARGS : [...ARGS, `--force-device-scale-factor=${scale}`];
  const browser = await chromium.launch({ args });
  for (const [name, page] of [
    ['dark', [23, 23, 23]],
    ['light', WHITE],
  ] as const) {
    const rows: Record<string, Record<string, string>> = {};
    for (const r of [0, 2, 4, 8, 14, 20]) {
      const tab = await browser.newPage({ viewport: { width: 60, height: 60 }, deviceScaleFactor: scale });
      await tab.setContent(`<body style="margin:0;background:rgb(${page})"><div style="position:absolute;left:${AT}px;
        top:${AT}px;width:${SIZE}px;height:${SIZE}px;border-radius:${r}px;outline:auto 1px rgb(${BLUE})"></div>`);
      const image = PNG.sync.read(await tab.screenshot());
      await tab.close();
      const middle = (AT + SIZE / 2) * scale;
      const compare = (haloRadius: number, haloWidth: number) => {
        let [largest, off, sum] = [0, 0, 0];
        for (let y = (AT - 3) * scale; y < middle; y++) {
          for (let x = (AT - 3) * scale; x < middle; x++) {
            const [px, py] = [x + 0.5 - middle, y + 0.5 - middle];
            const halo = border(px, py, (SIZE / 2 + 2) * scale, haloRadius * scale, haloWidth * scale);
            const ring = border(px, py, (SIZE / 2 + 1) * scale, (r && r + 1) * scale, 2 * scale);
            const drawn = over(over(page, WHITE, halo), BLUE, ring);
            const at = (y * image.width + x) * 4;
            const difference = Math.max(...drawn.map((v, i) => Math.abs(v - image.data[at + i])));
            largest = Math.max(largest, difference);
            sum += difference;
            if (difference > 16) off++;
          }
        }
        return `${Math.round(largest)}/${off}/${Math.round(sum)}`;
      };
      rows[`r=${r}`] = { now: compare(r && r + 2, 1) };
      for (const k of [0, 0.5, 1, 1.5, 2]) rows[`r=${r}`][`halo r+${k}`] = compare(r + k, 2);
    }
    console.log(`${scale}x, ${name} page`);
    console.table(rows);
  }
  await browser.close();
}
