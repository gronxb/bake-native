import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// The Images screen (tests/images): the box of an <img> follows its markup, not the bitmap.
// - width="90" height="30" on a photo of another shape: the box is 3 : 1.
// - .round (a rounded clip on a photo with no size of its own): the box keeps the photo's
//   landscape shape, wider than tall.
// - The paragraph over a tiled background image is on the screen.
// What the pixels inside the boxes look like is parity5's business, not this test's.

for (const id of ['images', 'images-react'] as const) {
  const renderer = id === 'images' ? 'octane' : 'react';
  test(
    `${renderer} sizes an image from its attributes and keeps a rounded photo's shape`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await expect(screen.getByText('Text over a background image', { exact: true })).toBeVisible();

      const sized = screen.getByRole('image', 'both attributes');
      await expect(sized).toBeVisible();
      const box = (await sized.boundingBox())!;
      expect(
        Math.abs(box.width / box.height - 3),
        `width="90" height="30" is 3 : 1, got ${box.width} x ${box.height}`,
      ).toBeLessThan(0.25);

      const rounded = screen.getByRole('image', 'rounded');
      await expect(rounded).toBeVisible();
      const round = (await rounded.boundingBox())!;
      expect(round.width, `the rounded photo is ${round.width} x ${round.height}`).toBeGreaterThan(round.height);

      if (id === 'images-react') {
        const scrollSvg = screen.getByRole('image', 'scroll svg');
        await expect(scrollSvg).toBeVisible();
        const svgBox = (await scrollSvg.boundingBox())!;
        expect(svgBox.width).toBeGreaterThan(20);
        expect(svgBox.height).toBeGreaterThan(15);

        const apng = screen.getByRole('image', 'animated apng');
        await expect(apng).toBeVisible();
        const apngBox = (await apng.boundingBox())!;
        expect(apngBox.width).toBeGreaterThan(20);
        expect(apngBox.height).toBeGreaterThan(20);
      }
    },
  );
}
