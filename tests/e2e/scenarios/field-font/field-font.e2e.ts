import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { inkSpan } from '../../support/ink-span.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/field-font: the value and the placeholder of a text field are drawn in its font-family, as in
// Chromium, also after the family changes. A host that leaves the family out draws them in the default
// font, where ten "i" are much narrower than ten "W".
const PARTS = ['value', 'placeholder', 'area'] as const;

test(
  'the value and the placeholder of a text field use its font-family, also after it changes',
  { tags: scenarioTags('field-font') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'field-font');
    const viewportWidth = device ? (await device.viewport()).width : VIEWPORT.width;

    /** For each part, how wide ten "i" are drawn compared to ten "W". */
    async function narrowToWide(picture: string) {
      const boxes = [];
      for (const part of PARTS) {
        boxes.push({
          part,
          narrow: await atRest(screen.getByTestId(`${part}-narrow`)),
          wide: await atRest(screen.getByTestId(`${part}-wide`)),
        });
      }
      const png = PNG.sync.read(readFileSync(await app.screenshot(picture)));
      return boxes.map(({ part, narrow, wide }) => {
        const spans = { narrow: inkSpan(png, narrow, viewportWidth), wide: inkSpan(png, wide, viewportWidth) };
        expect(spans.narrow, `${picture}, ${part}: ten "i" are drawn`).toBeGreaterThan(0);
        expect(spans.wide, `${picture}, ${part}: ten "W" are drawn`).toBeGreaterThan(0);
        return { part, ratio: spans.narrow / spans.wide };
      });
    }

    await expect(screen.getByText('Font: monospace')).toBeVisible();
    for (const { part, ratio } of await narrowToWide('field-font-monospace')) {
      expect(ratio, `${part}: monospace draws "i" as wide as "W"`).toBeGreaterThan(0.85);
    }

    await screen.getByRole('button', 'Change font').tap();
    await expect(screen.getByText('Font: default')).toBeVisible();
    for (const { part, ratio } of await narrowToWide('field-font-default')) {
      expect(ratio, `${part}: the default font draws "i" narrower than "W"`).toBeLessThan(0.6);
    }

    await screen.getByRole('button', 'Change font').tap();
    await expect(screen.getByText('Font: monospace')).toBeVisible();
    for (const { part, ratio } of await narrowToWide('field-font-monospace-again')) {
      expect(ratio, `${part}: monospace again after the default font`).toBeGreaterThan(0.85);
    }
  },
);
