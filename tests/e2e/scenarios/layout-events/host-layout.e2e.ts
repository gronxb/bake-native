import { expect, type Locator, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';

// tests/host-layout: the host gives a box its final size after the page's last commit. In the Brownfield
// app the root is smaller than the window and starts below a bar, so the modal's box is not the root's.
for (const id of ['host-layout', 'host-layout-react'] as const)
  test(
    `${id === 'host-layout' ? 'octane' : 'react'} onLayout follows a layout that no JavaScript asked for`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const unit = await cssScale(platform, device);
      /** How far the size that a box was told is from the one on the screen. Infinity: it was told nothing. */
      const told = async (text: Locator, box: Locator) => {
        const size = /told (\d+)x(\d+)$/.exec((await text.textContent()) ?? '');
        if (!size) return Infinity;
        const { width, height } = cssBox((await box.boundingBox())!, unit);
        return Math.max(Math.abs(Number(size[1]) - width), Math.abs(Number(size[2]) - height));
      };

      // The box is as large as the image in it. The exact size, 48x24, waits for #1066.
      const photo = screen.getByRole('image', 'Photo');
      await expect(photo).toBeVisible();
      await expect.poll(() => told(screen.getByText(/^Image told/), photo)).toBeLessThanOrEqual(1);

      // The tap that opens the modal is the last input: the event has to come without another one.
      await screen.getByRole('button', 'Open').tap();
      const modal = screen.getByRole('button', 'Modal box');
      await expect(modal).toBeVisible();
      await expect.poll(() => told(screen.getByTestId('modal-told'), modal)).toBeLessThanOrEqual(1);
    },
  );
