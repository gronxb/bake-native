import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { drawnColors } from '../../support/drawn-colors.ts';
import { isMobile, isWeb } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/controls: a disabled text field with colors of its own is drawn in exactly those colors, like the
// enabled field beside it, as in Chromium. A host that dims it by itself draws other ones.

test(
  'a disabled text field is drawn in the same colors as an enabled one',
  { tags: scenarioTags('native-controls') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'native-controls');
    const viewportWidth = device ? (await device.viewport()).width : VIEWPORT.width;
    // The line under the four fields: with it in the window, all of them are in the picture.
    const end = screen.getByText('End of the controls');
    if (isWeb(platform)) await end.scrollIntoView();
    else await scrollPageUntilVisible(screen, isMobile(platform), end);

    await expect(screen.getByTestId('value-enabled')).toBeEnabled();
    await expect(screen.getByTestId('value-disabled')).toBeDisabled();
    await expect(screen.getByTestId('placeholder-disabled')).toBeDisabled();

    const pairs = [];
    for (const part of ['value', 'placeholder'] as const) {
      const enabled = await atRest(screen.getByTestId(`${part}-enabled`));
      pairs.push({ part, enabled, disabled: await atRest(screen.getByTestId(`${part}-disabled`)) });
    }
    const png = PNG.sync.read(readFileSync(await app.screenshot('disabled-field-color')));
    for (const { part, enabled, disabled } of pairs) {
      const colors = drawnColors(png, enabled, viewportWidth);
      expect(colors.text, `${part}: the letters are drawn`).not.toBe(colors.background);
      expect(drawnColors(png, disabled, viewportWidth), `${part}: disabled like enabled`).toEqual(colors);
    }
  },
);
