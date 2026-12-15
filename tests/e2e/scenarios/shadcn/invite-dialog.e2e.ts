import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { keyboardTop } from '../../support/keyboard/frame.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// examples/shadcn, the "Invite people" Dialog: an email field above the role radios and Send invite,
// in a fixed box.
// Chromium is the reference (`interactive-widget=resizes-visual`, its default): a soft keyboard
// shrinks only the visual viewport, and a focused field it covers is scrolled into view through the
// visual viewport, which pans over the layout viewport. A `fixed` box does not move with a scroll of
// the page, so only that pan brings its field up. A drag pans the visual viewport first, even under
// the Dialog's scroll lock, so Send invite under the keyboard is reachable.
// A browser and a desktop window have no soft keyboard: there the field takes the focus and the
// invite is sent.
test(
  'the Invite dialog takes an email above the keyboard and sends the invite',
  { tags: [...scenarioTags('shadcn'), 'input'], timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');
    const mobile = isMobile(platform);
    const opener = screen.getByRole('button', 'Invite people').first();
    await scrollPageUntilVisible(screen, mobile, opener, { direction: 'down', timeout: 60000 });
    await atRest(opener);
    await opener.tap();
    await expect(screen.getByText('Invite to Acme').first()).toBeVisible();

    const field = screen.getByRole('textbox', 'Invite email').first();
    await field.tap();
    let top = Number.POSITIVE_INFINITY;
    if (mobile) {
      await expect
        .poll(() => device!.isKeyboardShown(), { timeout: 15000, message: 'the soft keyboard is up' })
        .toBe(true);
      const box = await atRest(field);
      top = await keyboardTop(device!);
      expect(box.y + box.height, `the focused field ends above the keyboard (top ${top})`).toBeLessThanOrEqual(top);
    } else await expect(field).toBeFocused();
    await field.fill('kai@acme.dev');
    await expect(field).toHaveValue('kai@acme.dev');

    // Send invite: above the keyboard, or brought up by a drag on the Dialog.
    const send = screen.getByRole('button', 'Send invite').first();
    if (mobile) {
      // Android lists no node the keyboard covers whole: there a missing Send invite is under it.
      let box = (await send.isVisible()) ? await atRest(send) : undefined;
      if (!box || box.y + box.height > top) {
        await screen.swipe({ from: { x: '50%', y: top - 20 }, to: { x: '50%', y: top - 220 }, duration: 900 });
        box = await atRest(send);
      }
      expect(
        box.y + box.height,
        `Send invite is above the keyboard or a drag brings it there (top ${top})`,
      ).toBeLessThanOrEqual(top);
    }
    await send.tap();
    await expect(screen.getByText('kai@acme.dev joins as member.').first()).toBeVisible();
  },
);
