// Chromium's focus ring (`outline: auto`), as the reference for the ring's unit tests:
//   node tests/e2e/parity5/focus-ring-probe.ts [scale ...]
// Draws the ring of a 32 px box over nothing at each scale, for border-radius 0, 2, 8 and a pill, without and with a
// 1 px border, without and with an `outline-offset`, and prints two lines of pixels as rrggbbaa: `edge` goes down through the middle of the top side, from
// 5 CSS px above the box to 5 CSS px in it; `corner` goes down the diagonal of the top left corner, from 3 CSS px
// outside the box to 9 CSS px in it. An offset moves both lines with the ring. A run of equal pixels is `count*color`.
// Each box has a screenshot of its own, 16 px from the top left corner. Chromium paints a page in tiles of 256 device px,
// and a ring that crosses the edge of a tile has other pixels there: up to 24 of 255 off, measured at 2.625.
// Every scale has a browser of its own: Chromium takes the ring's width from the scale it is started with. The color is
// given, because the one Chromium takes by itself depends on the system and the color scheme. Last run: Chromium
// 159.0.8154.6 on Windows 11, into native/rust/crates/bake-core/src/paint_effects/focus_ring_chromium.txt.
import { chromium } from 'playwright';

const scales = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 1.25, 1.5, 2, 2.625, 3];
const radii = [0, 2, 8, 9999];
const cases: Array<{ offset: number; borders: number[]; radii: number[] }> = [
  { offset: 0, borders: [0, 1], radii },
  { offset: 2, borders: [0, 1], radii },
  // Less than a device px, further out than the radius, and into the box.
  ...[0.5, 8, -3].map((offset) => ({ offset, borders: [0], radii: [2, 8] })),
];
const origin = 16;
const { PNG } = await import('pngjs');

for (const scale of scales) {
  const browser = await chromium.launch({
    args: [`--force-device-scale-factor=${scale}`, '--disable-lcd-text'],
  });
  const context = await browser.newContext({
    viewport: { width: 80, height: 80 },
    deviceScaleFactor: scale,
  });
  const page = await context.newPage();
  await page.setContent(
    `<!doctype html><style>
      body { margin: 0; background: transparent }
      i { position: absolute; left: ${origin}px; top: ${origin}px; box-sizing: border-box; width: 32px; height: 32px; border: 0 solid transparent;
        outline: rgb(0, 95, 204) auto 1px }
    </style><i></i>`,
  );
  const draw = async (border: number, radius: number, offset: number) => {
    await page
      .locator('i')
      .evaluate((box, style) => box.setAttribute('style', style), `border-width:${border}px;border-radius:${radius}px;outline-offset:${offset}px`);
    return PNG.sync.read(await page.screenshot({ omitBackground: true }));
  };
  const at = (image: Awaited<ReturnType<typeof draw>>, x: number, y: number) => {
    const i = (y * image.width + x) * 4;
    return image.data.subarray(i, i + 4).toString('hex');
  };
  const runs = (pixels: string[]) => {
    const out: Array<[number, string]> = [];
    for (const pixel of pixels) {
      const last = out.at(-1);
      if (last?.[1] === pixel) last[0]++;
      else out.push([1, pixel]);
    }
    return out.map(([count, pixel]) => `${count}*${pixel}`).join(' ');
  };
  const line = (from: number, to: number, pixel: (d: number) => string) => {
    const [start, end] = [Math.floor(from * scale), Math.floor(to * scale)];
    return runs(Array.from({ length: end - start }, (_, i) => pixel(start + i)));
  };
  for (const { offset, borders, radii } of cases)
    for (const border of borders)
      for (const radius of radii) {
        const image = await draw(border, radius, offset);
        const corner = origin * scale;
        const middle = corner + Math.floor(16 * scale);
        console.log(`${scale} radius ${radius} border ${border}${offset === 0 ? '' : ` offset ${offset}`}`);
        console.log(`  edge   ${line(-5 - offset, 5 - offset, (d) => at(image, middle, corner + d))}`);
        console.log(`  corner ${line(-3 - offset, 9 - offset, (d) => at(image, corner + d, corner + d))}`);
      }
  await browser.close();
}
