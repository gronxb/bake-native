import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { type Ring, readRing } from '../../support/ring-pixels.ts';

// The ring of the control that gets the focus when a dialog opens (#444). As in Chromium, it shows after a key opened
// the dialog and does not after a press. No engine reports `:focus-visible`, so the ring is read from a picture. In
// each test the same reading must also see the ring of a text field, which always shows: without it, "no ring" could
// mean that the picture cannot show one.

for (const id of ['focus-ring', 'focus-ring-react'] as const) {
  const tags = [...scenarioTags(id), 'a11y'];
  const reader = (app: Fixtures['app']) => async (ring: Ring) =>
    readRing(PNG.sync.read(readFileSync(await app.screenshot('ring-in-' + ring))), ring);

  test(
    id + ' shows the ring of the first control of a dialog that a key opened',
    { tags: [...tags, 'input'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const ring = reader(app);
      const field = screen.getByRole('textbox', 'Command');
      await field.tap();
      await expect.poll(() => ring('page'), { message: 'the ring of the field that has the focus' }).toBe('ring');
      expect(await ring('dialog'), 'the dialog is still closed').toBe('no ring');
      await field.press('Enter');
      await expect(screen.getByTestId('focused')).toHaveText('focused First');
      await expect.poll(() => ring('dialog'), { message: 'the ring of "First" after a key' }).toBe('ring');
    },
  );

  test(
    id + ' shows no ring on the first control of a dialog that a press opened',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const ring = reader(app);
      // UI Automation Invoke can focus the button before dispatching the click.
      // This case needs the pointer itself to move focus.
      const trigger = screen.getByRole('button', 'Open dialog');
      await expect(trigger).toBeVisible();
      const { x, y, width, height } = await trigger.boundingBox();
      await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
      // The line changes in a commit after the one that moved the focus, so a ring would be in the picture by now.
      await expect(screen.getByTestId('focused')).toHaveText('focused First');
      expect(await ring('dialog'), 'the ring of "First" after a press').toBe('no ring');
      await screen.getByRole('textbox', 'Note').tap();
      await expect(screen.getByTestId('focused')).toHaveText('focused Note');
      await expect.poll(() => ring('dialog'), { message: 'the ring of the field in the dialog' }).toBe('ring');
    },
  );
}
