import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { contrast, textOnBackground } from '../../support/text-contrast.ts';
import { only } from '../../support/platform.ts';

// The first screen of examples/router gives its <Header> a red `tintColor`, the city screen gives none. The bar is one
// UINavigationBar for both, and the city's action must not take the red of the screen before it.
// Run it on iOS 18.1: there it fails without the repair. On iOS 26.4.1 an action without a tint of its own is dark
// whatever the bar's tint is, so the test passes there with and without the repair.
test(
  'an action on a pushed screen without a tintColor does not take the tint of the screen before it',
  {
    ...only(['ios'], 'only on iOS do all screens share one UINavigationBar with a tint of its own'),
    tags: scenarioTags('router-react'),
    timeout: 90000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    // Over a light page in a light system nothing else gives the action a color.
    await device!.setAppearance('light');
    await openScenario({ app, device, platform }, 'router-react', { clearScreen: true });
    const { width } = await device!.viewport();

    /** The color of the action's text on the screenshot, once the action has stopped moving. */
    const colorOf = async (action: string) => {
      const box = await atRest(screen.getByRole('button', { name: action, exact: true }));
      const picture = await app.screenshot(`header-tint-${action}`);
      const { text, background } = textOnBackground(PNG.sync.read(readFileSync(picture)), box, width);
      expect(contrast(text, background)).toBeGreaterThanOrEqual(3);
      const [red, green, blue] = text;
      return red - Math.max(green, blue) > 60 ? 'red' : 'another color';
    };

    await expect(screen.getByText('Open Kyoto')).toBeVisible();
    expect(await colorOf('Explore')).toBe('red');

    await screen.getByText('Open Kyoto').tap();
    await expect(screen.getByText('Kyoto map')).toBeVisible();
    await expect(screen.getByText('Open Kyoto')).toBeHidden();
    expect(await colorOf('Save')).toBe('another color');

    await screen.getByText('Previous stop', { exact: true }).tap();
    await expect(screen.getByText('Open Kyoto')).toBeVisible();
    await expect(screen.getByText('Kyoto map')).toBeHidden();
    expect(await colorOf('Explore')).toBe('red');
  },
);
