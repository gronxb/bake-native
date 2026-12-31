import { expect, type Locator, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';

// tests/host-layout: the host gives a box its final size after the page's last commit. In the Brownfield
// app the root is smaller than the window and starts below a bar, so the modal's box is not the root's.
const INSET = 80; // of the modal's inner box, from each side (styles.css)
for (const id of ['host-layout', 'host-layout-react'] as const)
  test(
    `${id === 'host-layout' ? 'octane' : 'react'} onLayout follows a layout that no JavaScript asked for`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const unit = await cssScale(platform, device);
      const box = async (of: Locator) => cssBox((await of.boundingBox())!, unit);
      /**
       * How far the size that was told is from `inner` on the screen and `inset` around it. Infinity: nothing was told.
       * The page writes whole numbers, so a told size that is wrong by 1 or less can pass.
       */
      const told = async (text: Locator, inner: Locator, inset = 0) => {
        const size = /told (\d+)x(\d+)$/.exec((await text.textContent()) ?? '');
        if (!size) return Infinity;
        const { width, height } = await box(inner);
        return Math.max(Math.abs(Number(size[1]) - width - 2 * inset), Math.abs(Number(size[2]) - height - 2 * inset));
      };

      // The box is as large as the image in it. The exact size, 48x24, waits for #1066.
      const photo = screen.getByRole('image', 'Photo');
      await expect(photo).toBeVisible();
      await expect.poll(() => told(screen.getByText(/^Image told/), photo)).toBeLessThanOrEqual(1);

      // The tap that opens the modal is the last input: the event has to come without another one.
      const open = screen.getByRole('button', 'Open');
      const seen = await box(open);
      await open.tap();
      // Never compare with a box as large as the window: agent-device's snapshot cuts it at Android's status bar.
      const inner = screen.getByRole('button', 'Inset box');
      await expect(inner).toBeVisible();
      await expect.poll(() => told(screen.getByTestId('modal-told'), inner, INSET)).toBeLessThanOrEqual(1);

      // The modal starts at the window's corner. The button tells how far that is from the test's zero point.
      const at = /at (-?[\d.]+),(-?[\d.]+)$/.exec((await screen.getByTestId('open-at').textContent()) ?? '')!;
      const { x, y } = await box(inner);
      expect(Math.abs(x - INSET - (seen.x - Number(at[1])))).toBeLessThanOrEqual(1);
      expect(Math.abs(y - INSET - (seen.y - Number(at[2])))).toBeLessThanOrEqual(1);
    },
  );

// Three 20px lines leave 120px to distribute in each 180px stack.
const lineTops = {
  between: [0, 80, 160],
  around: [20, 80, 140],
  evenly: [30, 80, 130],
  start: [40, 20, 0],
  end: [160, 140, 120],
  baseline: [160, 140, 120],
};
for (const id of ['host-layout', 'host-layout-react'] as const)
  test(
    `${id} distributes wrapped lines and preserves logical edges in wrap-reverse`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      // Wait for the delayed image above the stacks to take its final place.
      await screen.getByText(/^Image told \d+x\d+$/).waitFor();
      const unit = await cssScale(platform, device);
      const top = async (name: string) => cssBox((await screen.getByTestId(name).boundingBox())!, unit).y;
      const origin = await top('between-1');
      for (const [mode, positions] of Object.entries(lineTops)) {
        for (const [index, y] of positions.entries()) {
          const marker = `${mode}-${index + 1}`;
          expect(Math.abs((await top(marker)) - origin - y), marker).toBeLessThanOrEqual(1);
        }
      }
    },
  );
