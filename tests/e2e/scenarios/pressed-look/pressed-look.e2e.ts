import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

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
          for (const [index, look] of LOOKS.entries()) {
            const button = screen.getByTestId(`${where} ${look}`);
            if (way === 'tap') await button.tap();
            else await button.longPress({ duration: 300 });
            const n = index + 1;
            await expect(screen.getByText(`${where} ${look}: in 1 press 1 out 1`)).toBeVisible();
            await expect(screen.getByText(`all: in ${n} press ${n} out ${n}`)).toBeVisible();
          }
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
      // The left end of "Under" is free, its lower right corner is covered by "Over".
      await under.tap({ position: { x: 40, y: 10 } });
      await expect(screen.getByText(/^under: in 0 press 1 out 0$/)).toBeVisible();
      await under.tap({ position: { x: 160, y: 34 } });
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
