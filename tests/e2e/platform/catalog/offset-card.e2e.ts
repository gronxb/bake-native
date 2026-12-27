import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';
import { only } from '../../support/platform.ts';

// Only for a picture, not for a merge. Places in the card, whose corner is 46 px left of and above `kid`.
const POINTS: [what: string, x: number, y: number, colour: [number, number, number]][] = [
  ['the border of html', 3, 100, [0x7c, 0x3a, 0xed]],
  ['the box with z-index -1 over the border of html', 3, 200, [0xec, 0x48, 0x99]],
  ['the box with z-index -1 over the gradient of html', 12, 262, [0xec, 0x48, 0x99]],
  ['#root over the box with z-index -1', 140, 180, [0xff, 0xff, 0xff]],
  ['the child of #root', 120, 60, [0x1d, 0x4e, 0xd8]],
  ['the gradient of html, near its end', 140, 345, [150, 198, 250]],
  ['the host right of the card', 288, 200, [52, 199, 89]],
  ['the host below the card', 140, 368, [52, 199, 89]],
];

test(
  'what the page paints, in a card',
  {
    tags: scenarioTags('offset-card-react'),
    ...only(['ios', 'android'], 'a card exists only in the iOS and Android host apps'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'offset-card-react');
    const kid = screen.getByTestId('page-draw-card-kid');
    await expect(kid).toBeVisible();
    const scale = await cssScale(platform, device);
    const box = cssBox(await kid.boundingBox(), scale);
    const png = PNG.sync.read(readFileSync(await app.screenshot('page-draw-card')));
    const viewport = await device!.viewport();
    const pixels = (png.width / viewport.width) * scale;
    const wrong: string[] = [];
    for (const [what, x, y, colour] of POINTS) {
      const at = [box.x - 46 + x, box.y - 46 + y].map((value) => Math.round(value * pixels));
      const start = (at[1]! * png.width + at[0]!) * 4;
      const found = [...png.data.subarray(start, start + 3)];
      const line = `${what} at ${x},${y}: ${found}, expected ${colour}`;
      console.log(line);
      if (found.some((value, i) => Math.abs(value - colour[i]!) > 12)) wrong.push(line);
    }
    expect(wrong).toEqual([]);
  },
);
