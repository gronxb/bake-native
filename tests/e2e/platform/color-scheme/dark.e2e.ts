import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/color-scheme in dark mode. The common test (scenarios/color-scheme) takes the scheme the target has. Here
// the test sets it, which each kind of host does in its own way: a phone changes it for the whole device, also under
// an open app, and a desktop window gets one at its launch. No test changes the setting of a computer.
const IDS = ['color-scheme-react', 'color-scheme'] as const;

async function expectScheme(screen: Screen, id: (typeof IDS)[number], now: string, first: string, events: string) {
  await expect(screen.getByText(`events: ${events}`)).toBeVisible();
  await expect(screen.getByText(`css: ${now}`)).toBeVisible();
  await expect(screen.getByText(`plain: ${now}`)).toBeVisible();
  if (id === 'color-scheme-react') await expect(screen.getByText(`hook: ${now}`)).toBeVisible();
  await expect(screen.getByText(`first: ${first}`)).toBeVisible();
}

for (const id of IDS) {
  test(
    `an open screen follows the device, and one opened in dark mode starts dark (${id})`,
    { tags: scenarioTags(id), ...only(['ios', 'android'], 'changes the color scheme of the device') },
    async ({ device, platform, screen }: Fixtures) => {
      await device!.setAppearance('light');
      try {
        await openScenario({ device, platform }, id);
        await expectScheme(screen, id, 'light', 'light', 'none');
        await device!.setAppearance('dark');
        await expectScheme(screen, id, 'dark', 'light', 'dark');
        await device!.setAppearance('light');
        await expectScheme(screen, id, 'light', 'light', 'dark light');

        await device!.setAppearance('dark');
        await openScenario({ device, platform }, id);
        await expectScheme(screen, id, 'dark', 'dark', 'none');
      } finally {
        await device!.setAppearance('light');
      }
    },
  );

  test(
    `a window that is dark starts dark (${id})`,
    { tags: scenarioTags(id), ...only(['macos', 'windows'], 'gives the window its color scheme at the launch') },
    async ({ app, platform, screen }: Fixtures) => {
      for (const colorScheme of ['dark', 'light'] as const) {
        await openScenario({ app, platform }, id, { colorScheme });
        await expectScheme(screen, id, colorScheme, colorScheme, 'none');
      }
    },
  );
}
