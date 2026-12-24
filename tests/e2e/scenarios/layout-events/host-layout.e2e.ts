import { expect, test } from 'e2e';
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
      await expect(screen.getByText('Image told 48x24', { exact: true })).toBeVisible();

      // The tap that opens the modal is the last input: the event has to come without another one.
      await screen.getByRole('button', 'Open').tap();
      const modal = screen.getByRole('button', 'Modal box');
      await expect(modal).toBeVisible();
      const unit = await cssScale(platform, device);
      await expect
        .poll(async () => {
          const told = /^Modal told (\d+)x(\d+)$/.exec((await screen.getByTestId('modal-told').textContent()) ?? '');
          const box = cssBox((await modal.boundingBox())!, unit);
          if (!told) return Infinity;
          return Math.max(Math.abs(Number(told[1]) - box.width), Math.abs(Number(told[2]) - box.height));
        })
        .toBeLessThanOrEqual(1);
    },
  );
