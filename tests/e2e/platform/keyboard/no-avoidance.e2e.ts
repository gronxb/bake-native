import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { cssScale } from '../../support/css-box.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';

for (const [id, opener, field, action] of [
  ['keyboard-focus', '', 'Raw message', 'Deploys'],
  ['modal-dialog', 'Open full modal', 'Modal note', 'Close full'],
  ['modal-dialog', 'Open sheet', 'Sheet note', 'Close sheet'],
] as const) {
  test(
    `${field} leaves unwrapped geometry and hit targets in place`,
    {
      tags: [...scenarioTags(id), 'a11y'],
      ...only(['ios', 'android'], 'Requires a real software keyboard covering the layout viewport'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      if (opener) await screen.getByRole('button', opener).tap();
      const input = screen.getByRole('textbox', field);
      const button = screen.getByRole('button', action);
      const title = opener
        ? screen.getByText(opener === 'Open sheet' ? 'Sheet dialog open' : 'Full modal open')
        : screen.getByTestId('status');
      const bar = screen.getByTestId('raw-bar');
      // Android marks a view behind the IME invisible. The regular snapshot drops it,
      // but the raw accessibility node still carries its actual screen bounds.
      const coveredBar = {
        async boundingBox() {
          const { nodes } = await device!.unstable_raw.client.capture.snapshot({ raw: true });
          const matches = nodes.filter((node) => node.identifier === 'raw-bar');
          expect(matches).toHaveLength(1);
          return matches[0].rect ?? null;
        },
      };
      const measure = (keyboardOpen: boolean) => {
        const footer = keyboardOpen && platform === 'android' ? coveredBar : bar;
        const targets = opener ? [title, input, button] : [title, screen.getByTestId('raw-page'), footer, button];
        return Promise.all(targets.map((target) => atRest(target)));
      };
      const scale = await cssScale(platform, device);
      const keyboard = (shown: boolean) => expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(shown);
      await keyboard(false);
      const before = await measure(false);
      await input.tap();
      await keyboard(true);
      await expectKeyboardWindow(device!, `${field} tapped`);
      const after = await measure(true);
      for (const [i, box] of after.entries()) {
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(Math.abs(box[key] - before[i][key]) / scale, `target ${i} ${key}`).toBeLessThanOrEqual(1);
      }
      await title.tap();
      await keyboard(false);
      if (!opener) await expect(bar).toBeVisible();
      await button.tap();
      if (opener) await expect(input).toBeHidden();
      else await expect(screen.getByText('Deploys 1 / second empty')).toBeVisible();
    },
  );
}
