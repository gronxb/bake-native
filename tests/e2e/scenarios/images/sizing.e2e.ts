import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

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
        const unit = await cssScale(platform, device);
        const scrollSvg = screen.getByRole('image', 'scroll svg');
        await expect(scrollSvg).toBeVisible();
        const svgBox = cssBox((await scrollSvg.boundingBox())!, unit);
        expect(svgBox.width).toBeGreaterThan(20);
        expect(svgBox.height).toBeGreaterThan(15);

        const apng = screen.getByRole('image', 'animated apng');
        await expect(apng).toBeVisible();
        const apngBox = cssBox((await apng.boundingBox())!, unit);
        expect(apngBox.width).toBeGreaterThan(20);
        expect(apngBox.height).toBeGreaterThan(20);

        // Inline-flex and inline-block wrappers containing replaced <img> stay on the same line
        // and shrink-to-fit their content instead of breaking lines or stretching to parent width.
        const mobile = isMobile(platform);
        const inlineStart = screen.getByText('InlineStart', { exact: true });
        const flexIcon = screen.getByRole('image', 'inline flex icon');
        const blockIcon = screen.getByRole('image', 'inline block icon');
        const inlineEnd = screen.getByText('InlineEnd', { exact: true });
        await scrollPageUntilVisible(screen, mobile, inlineStart);
        await expect(inlineStart).toBeVisible();
        await expect(flexIcon).toBeVisible();
        await expect(blockIcon).toBeVisible();
        await expect(inlineEnd).toBeVisible();

        const startBox = cssBox((await inlineStart.boundingBox())!, unit);
        const flexIconBox = cssBox((await flexIcon.boundingBox())!, unit);
        const blockIconBox = cssBox((await blockIcon.boundingBox())!, unit);
        const endBox = cssBox((await inlineEnd.boundingBox())!, unit);

        expect(
          Math.abs(flexIconBox.y - startBox.y),
          `inline-flex img must share line with InlineStart: start=${JSON.stringify(startBox)} flex=${JSON.stringify(flexIconBox)}`,
        ).toBeLessThan(14);
        expect(
          Math.abs(blockIconBox.y - startBox.y),
          `inline-block img must share line with InlineStart: start=${JSON.stringify(startBox)} block=${JSON.stringify(blockIconBox)}`,
        ).toBeLessThan(14);
        expect(
          Math.abs(endBox.y - startBox.y),
          `InlineEnd must stay on the same line: start=${JSON.stringify(startBox)} end=${JSON.stringify(endBox)}`,
        ).toBeLessThan(14);
        expect(flexIconBox.x).toBeGreaterThanOrEqual(startBox.x + startBox.width - 2);
        expect(blockIconBox.x).toBeGreaterThanOrEqual(flexIconBox.x + flexIconBox.width - 2);
        expect(endBox.x).toBeGreaterThanOrEqual(blockIconBox.x + blockIconBox.width - 2);
        expect(
          blockIconBox.x - (flexIconBox.x + flexIconBox.width),
          `inline-flex wrapper must shrink-to-fit instead of stretching: flex=${JSON.stringify(flexIconBox)} block=${JSON.stringify(blockIconBox)}`,
        ).toBeLessThan(24);
        expect(
          endBox.x - (blockIconBox.x + blockIconBox.width),
          `inline-block wrapper must shrink-to-fit instead of stretching: block=${JSON.stringify(blockIconBox)} end=${JSON.stringify(endBox)}`,
        ).toBeLessThan(24);

        const badge = screen.getByTestId('inline-flex-badge');
        await scrollPageUntilVisible(screen, mobile, badge);
        await expect(badge).toBeVisible();
        const badgeBox = cssBox((await badge.boundingBox())!, unit);
        expect(
          badgeBox.width,
          `inline-flex icon+text badge in a 280px block container must shrink-to-fit, got ${JSON.stringify(badgeBox)}`,
        ).toBeGreaterThan(30);
        expect(
          badgeBox.width,
          `inline-flex icon+text badge in a 280px block container must not stretch to 280px, got ${JSON.stringify(badgeBox)}`,
        ).toBeLessThan(140);
      }
    },
  );
}
