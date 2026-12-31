import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';

// examples/ui-sdk-showcase, the command palette: a top-layer Dialog near the top of the screen. As in
// Chromium (`interactive-widget=resizes-visual`, its default) the soft keyboard shrinks only the
// visual viewport, so a fixed box whose focused field it does not cover stays where it is. The iOS
// host used to pan the visual viewport up to bring the palette's list above the keyboard too.
test(
  'the command palette stays put when the keyboard comes up',
  {
    tags: scenarioTags('ui-sdk-showcase'),
    ...only(['ios', 'android'], 'raises the soft keyboard under a top-layer dialog (device.isKeyboardShown)'),
    timeout: 120000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'ui-sdk-showcase');
    const opener = screen.getByRole('button', 'Search commands').first();
    await screen.scrollUntilVisible(opener, { direction: 'up' });
    await opener.tap();
    const field = screen.getByRole('textbox', 'Search commands').first();
    await field.waitFor();
    const before = await atRest(field);
    await field.tap();
    await expect
      .poll(() => device!.isKeyboardShown(), { timeout: 15000, message: 'the palette field tapped: soft keyboard up' })
      .toBe(true);
    await expectKeyboardWindow(device!, 'the palette field tapped');
    const after = await atRest(field);
    expect(
      Math.abs(after.y - before.y),
      `the palette stays put (field at ${before.y}, now ${after.y})`,
    ).toBeLessThanOrEqual(1);
    await field.pressSequentially('dep');
    await expect(field).toHaveValue('dep');
  },
);
