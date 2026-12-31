import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';

// tests/page-root/*/src/styles.css. A picture can have the color profile of its screen, so a pixel counts as the
// nearest of these colors. `nothing` is what the window shows when the page paints nothing.
const COLORS = {
  'border of html': [0x7c, 0x3a, 0xed],
  'gradient of html, first half': [0xfd, 0xe6, 0x8a],
  'gradient of html, second half': [0x93, 0xc5, 0xfd],
  'shadow of #root': [0x11, 0x18, 0x27],
  'border of #root': [0x0f, 0x76, 0x6e],
  'background of #root': [0x86, 0xef, 0xac],
  'box with z-index -1': [0xec, 0x48, 0x99],
  nothing: [0xff, 0xff, 0xff],
} as const;
type Color = keyof typeof COLORS;

function nearest(pixel: Uint8Array): Color {
  const distance = (name: Color) => COLORS[name].reduce((sum, value, i) => sum + (value - pixel[i]!) ** 2, 0);
  return (Object.keys(COLORS) as Color[]).reduce((best, name) => (distance(name) < distance(best) ? name : best));
}

// From the left edge of the window to the header: the border of html, the margin of body, the border of #root.
const HEADER_X = 6 + 20 + 4;

for (const id of ['page-root', 'page-root-react'] as const) {
  test(
    id + ' shows the borders, backgrounds and shadow of html and #root in the order of the browser',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByTestId('footer')).toBeVisible();
      const scale = await cssScale(platform, device);
      const header = cssBox(await screen.getByTestId('header').boundingBox(), scale);
      const footer = cssBox(await screen.getByTestId('footer').boundingBox(), scale);
      const png = PNG.sync.read(readFileSync(await app.screenshot(`${id}-paint`)));
      const width = header.width + 2 * HEADER_X;
      const [left, top, low, under] = [header.x - HEADER_X, header.y + 20, footer.y - 20, header.y + 120];

      const points: [x: number, y: number, color: Color][] = [
        [3, top, 'border of html'],
        [width - 3, top, 'border of html'],
        [14, top, 'gradient of html, first half'],
        [14, low, 'gradient of html, second half'],
        [23.5, top, 'shadow of #root'],
        [28, top, 'border of #root'],
        [38, low, 'background of #root'],
        // The box starts at the left edge of the window and is 60 wide.
        [3, under, 'box with z-index -1'],
        [14, under, 'box with z-index -1'],
        [23.5, under, 'shadow of #root'],
        [38, under, 'background of #root'],
      ];
      const seen = points.map(([x, y]) => {
        const [column, row] = [left + x, y].map((value) => Math.floor((value * png.width) / width));
        return nearest(png.data.subarray((row! * png.width + column!) * 4));
      });
      const list = (colors: Color[]) => points.map(([x, y], i) => `${x}, ${Math.round(y)}: ${colors[i]}`);
      expect(list(seen)).toEqual(list(points.map(([, , color]) => color)));
    },
  );
}
