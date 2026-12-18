import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// CSS 2.2 Appendix E Step 8: a `position: relative` button nested inside a plain static wrapper
// paints in tree order above an earlier `position: absolute` sibling (`z-index: auto`) and
// receives hits above it across all five platforms.

function countColorPixels(png: PNG, startY: number, match: (r: number, g: number, b: number) => boolean): number {
  let count = 0;
  for (let i = startY * png.width * 4; i < png.data.length; i += 4) {
    if (png.data[i + 3] > 200 && match(png.data[i], png.data[i + 1], png.data[i + 2])) {
      count++;
    }
  }
  return count;
}

test(
  'nested position:relative inside a static wrapper paints and hits above an earlier position:absolute sibling',
  { tags: [...scenarioTags('modal-dialog'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'modal-dialog');
    await expect(screen.getByText('Paint hit: none')).toBeVisible();

    const png = PNG.sync.read(readFileSync(await app.screenshot('paint-order-relative-vs-absolute')));
    // Skip top window chrome (macOS red traffic light / mobile status bar) when counting stage pixels.
    const startY = Math.floor(png.height * 0.12);
    const redPixels = countColorPixels(png, startY, (r, g, b) => r > 180 && g < 110 && b < 110);
    const bluePixels = countColorPixels(png, startY, (r, g, b) => b > 180 && r < 100 && g < 140);

    expect(
      redPixels,
      'earlier position:absolute red layer should remain visible around the padded inner box',
    ).toBeGreaterThan(1200);
    expect(
      bluePixels,
      'later nested position:relative blue box must paint above the earlier red absolute sibling',
    ).toBeGreaterThan(1000);

    await screen.getByRole('button', 'Nested relative').tap();
    await expect(screen.getByText('Paint hit: inner')).toBeVisible();
  },
);
