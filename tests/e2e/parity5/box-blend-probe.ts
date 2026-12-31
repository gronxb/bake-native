// Chromium's soft edges in a plain color, as the reference for `BoxCanvas::blend`:
//   node tests/e2e/parity5/box-blend-probe.ts > native/rust/crates/bake-svg/src/boxes/blend_chromium.txt
// Draws a box with round corners in each color on each page. `coverage` is how much of each pixel in the top left corner
// the box covers, for the pixels it covers in part, in hex. It is read from a black box on a white page, where the page
// loses exactly that much light. The other lines are `page color alpha pixels...`: Chromium's colors of the same pixels.
// Last run: Chromium 159.0.8154.6 on Windows 11.
import { chromium } from 'playwright';

const { PNG } = await import('pngjs');
const radius = 23;
const pages = ['ffffff', '336699', '111827', 'facc15'];
// Skia has steps of its own for opaque colors and for black.
const colors = [
  ['005fcc', 255],
  ['ffffff', 255],
  ['000000', 51],
  ['16a34a', 89],
] as const;
// Not in the reference. `--check` tells how many of their pixels the rule gives.
const others = [
  ['dc2626', 255],
  ['000000', 255],
  ['2563eb', 128],
  ['facc15', 204],
] as const;

const browser = await chromium.launch({ args: ['--force-device-scale-factor=1', '--disable-lcd-text'] });
const context = await browser.newContext({ viewport: { width: 120, height: 120 } });
const page = await context.newPage();

const channels = (hex: string) => [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** The pixels of the top left corner, as rrggbb. */
async function corner(background: string, color: string, alpha: number): Promise<string[]> {
  await page.setContent(
    `<body style="margin:0;background:#${background}"><i style="position:absolute;left:20px;top:20px;width:70px;` +
      `height:62px;border-radius:${radius}px;background:rgba(${channels(color)},${alpha / 255})"></i>`,
  );
  const image = PNG.sync.read(await page.screenshot());
  return Array.from({ length: radius * radius }, (_, i) => {
    const at = ((20 + Math.floor(i / radius)) * image.width + 20 + (i % radius)) * 4;
    return image.data.subarray(at, at + 3).toString('hex');
  });
}

const coverage = (await corner('ffffff', '000000', 255)).map((pixel) => 255 - channels(pixel)[0]);
const partly = (pixels: string[]) => pixels.filter((_, i) => coverage[i] > 0 && coverage[i] < 255);

if (process.argv.includes('--check')) {
  // Skia's `SkARGB32_Blitter`; `native/rust/crates/bake-svg/src/boxes/blend.rs` has the same rule and its source.
  for (const [color, alpha] of others)
    for (const background of pages) {
      const source = [...channels(color).map((v) => Math.round((v * alpha) / 255)), alpha];
      const rule = coverage.map((covered) => {
        const [r, g, b, a] = source.map((v) => (v * (covered + 1)) >> 8);
        return [r, g, b].map((v, k) => v + ((channels(background)[k] * (256 - a)) >> 8));
      });
      const drawn = await corner(background, color, alpha);
      const off = drawn.map((pixel, i) =>
        coverage[i] === 0 ? 0 : Math.max(...channels(pixel).map((v, k) => Math.abs(v - rule[i][k]))),
      );
      const wrong = off.filter((difference) => difference > 0).length;
      console.log(
        `#${color} ${alpha} on #${background}: ${wrong} of ${partly(drawn).length} differ, by at most ${Math.max(...off)}`,
      );
    }
} else {
  console.log(
    `coverage ${coverage
      .filter((v) => v > 0 && v < 255)
      .map((v) => v.toString(16).padStart(2, '0'))
      .join(' ')}`,
  );
  for (const [color, alpha] of colors)
    for (const background of pages)
      console.log(`${background} ${color} ${alpha} ${partly(await corner(background, color, alpha)).join(' ')}`);
}
await browser.close();
