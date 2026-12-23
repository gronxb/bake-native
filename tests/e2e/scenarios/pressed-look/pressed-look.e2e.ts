import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { hold } from '../../support/hold.ts';

// tests/pressed-look: a look that changes the paint order while the finger is down. A host that takes
// the pressed view out of its window to give it the new place ends the touch there: iOS then sent no
// press, and often no press-out. Focus in a view that is taken out is lost on Android as well.
const LOOKS = ['transform', 'opacity', 'z-index', 'at once', 'later', 'touchable'];

for (const id of ['pressed-look', 'pressed-look-react'] as const) {
  const tags = scenarioTags(id);
  for (const where of ['page', 'scroll']) {
    for (const way of ['tap', 'held tap'] as const) {
      test(
        `${id}: a ${way} on a button in the ${where} is one press, whatever its look`,
        { tags },
        async ({ app, device, platform, screen }: Fixtures) => {
          await openScenario({ app, device, platform }, id);
          for (const look of LOOKS) {
            const button = screen.getByTestId(`${where} ${look}`);
            if (way === 'tap') await button.tap();
            else await hold(screen, platform, button, 300, `${id}, ${where} ${look}`);
          }
          // Press-in, press and press-out of every button at once, so a failure names each look that loses one.
          await expect(screen.getByTestId('list')).toHaveText(LOOKS.map((look) => `${where} ${look} 1/1/1`).join(', '));
        },
      );
    }
  }

  test(
    `${id}: after the press the button is under its neighbour again`,
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const under = screen.getByTestId('under');
      // The left end of "Under" is free, its lower right corner is covered by "Over". From the measured
      // boxes, because Android counts a position in device pixels.
      const box = await under.boundingBox();
      const over = await screen.getByTestId('over').boundingBox();
      const covered = { x: (over.x - box.x + box.width) / 2, y: (over.y - box.y + box.height) / 2 };
      // Left and top edge of "Over", right and bottom edge of "Under": the point lies in both.
      expect(covered.x).toBeGreaterThan(over.x - box.x);
      expect(covered.y).toBeGreaterThan(over.y - box.y);
      expect(covered.x).toBeLessThan(box.width);
      expect(covered.y).toBeLessThan(box.height);
      await under.tap({ position: { x: (over.x - box.x) / 3, y: box.height / 4 } });
      await expect(screen.getByText(/^under: in 0 press 1 out 0$/)).toBeVisible();
      await under.tap({ position: covered });
      await expect(screen.getByText(/^over: in 0 press 1 out 0$/)).toBeVisible();
    },
  );

  test(
    `${id}: a field keeps its focus while its box gets another place in the paint order`,
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('field').tap();
      await expect(screen.getByText('box faded, blurred 0')).toBeVisible();
      await expect(screen.getByTestId('field')).toBeFocused();
    },
  );
}
