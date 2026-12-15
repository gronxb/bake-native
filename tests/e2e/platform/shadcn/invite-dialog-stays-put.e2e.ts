import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { keyboardTop } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';

// A text field inside a fixed Dialog and the soft keyboard on an iPhone (examples/shadcn in the
// Brownfield app, its "Invite people" Dialog: an email field above the role radios and the Send
// invite / Cancel buttons).
//
// - The Dialog opened on a scrolled page is drawn at once: its content was created off screen at
//   its scroll-0 place and waited for a scroll that never came, so the card stayed blank.
// - The keyboard shrinks only the visual viewport, as in Chromium (`interactive-widget`'s default,
//   `resizes-visual`): the layout viewport keeps its size and place, and so do `fixed` and
//   top-layer boxes. The field is above the keyboard, so nothing pans: the Dialog stays where it
//   was, its title below the navigation bar. (The host used to pan the Dialog up to bring its
//   buttons above the keyboard too, which put its title under the bar.)
// - Once the keyboard is down the Dialog is back where it was and the field still has what was
//   typed.
// - Send invite, under the keyboard or not, is reachable: a drag pans the visual viewport first
//   (even under the Dialog's scroll lock), and a tap on Send invite where the drag left it
//   reaches it (the host and the core agree on where the panned Dialog is).
//
// The reveal of a covered field and the invite itself, on every target, are
// scenarios/shadcn/invite-dialog.e2e.ts.

const EMAIL = 'kai@acme.dev';

test(
  'a field in a fixed Dialog: the keyboard moves nothing it does not cover, and the field keeps its value',
  {
    tags: [...scenarioTags('shadcn'), 'input'],
    timeout: 300000,
    ...only(
      ['ios'],
      "an iPhone's keyboard ends below the Dialog's email field, so the Dialog must not move, under the Brownfield host's navigation bar",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');
    const keyboard = (shown: boolean) =>
      expect
        .poll(() => device!.isKeyboardShown(), {
          timeout: 15000,
          message: `the soft keyboard is ${shown ? 'up' : 'down'}`,
        })
        .toBe(shown);
    const opener = screen.getByRole('button', 'Invite people').first();
    await screen.scrollUntilVisible(opener, { direction: 'down', timeout: 60000 });
    await atRest(opener);
    await opener.tap();

    // Drawn at once, on the scrolled page.
    const title = screen.getByText('Invite to Acme').first();
    const send = screen.getByRole('button', 'Send invite').first();
    const field = screen.getByRole('textbox', 'Invite email').first();
    await expect(title).toBeVisible();
    await expect(send, 'Send invite is drawn when the Dialog opens').toBeVisible();
    await expect(field, 'the empty field').toHaveValue('');
    const before = await atRest(title);
    const sendBefore = (await send.boundingBox())!;
    const navigation = (await screen.getByRole('navigation').first().boundingBox())!;
    const bar = navigation.y + navigation.height;
    expect(before.y, 'the Dialog opens below the navigation bar').toBeGreaterThanOrEqual(bar);

    // Focus and type: the keyboard is up (a hardware keyboard would leave nothing to check).
    await field.tap();
    await field.pressSequentially(EMAIL);
    await keyboard(true);
    const top = await keyboardTop(device!);
    const editing = await atRest(field);
    expect(editing.y + editing.height, 'the field is above the keyboard (nothing to reveal)').toBeLessThanOrEqual(top);
    await expect(field, 'the field shows the typed value').toHaveValue(EMAIL);
    const still = await atRest(title);
    expect(
      Math.abs(still.y - before.y),
      `the Dialog stays put with the keyboard up (was at ${before.y}, now ${still.y})`,
    ).toBeLessThanOrEqual(1);
    expect(still.y, "the Dialog's title stays below the navigation bar").toBeGreaterThanOrEqual(bar);

    // A tap on the description, text that takes no focus, puts the keyboard away (Return would
    // not: Enter keeps the focus in its field). The Dialog is back in place with the value.
    await screen
      .getByText(/^They get an email/)
      .first()
      .tap();
    await keyboard(false);
    const back = await atRest(send);
    expect(Math.abs(back.y - sendBefore.y), 'Send invite is back where it was').toBeLessThanOrEqual(1);
    await expect(field, 'the field still shows the typed value').toHaveValue(EMAIL);

    // Focused again, Send invite takes a tap where the Dialog shows it: above the keyboard, or
    // after a slow drag up on the Dialog (the visual viewport pans first).
    await field.tap();
    await keyboard(true);
    const again = await keyboardTop(device!);
    let reach = await atRest(send);
    if (reach.y + reach.height > again) {
      const x = '50%' as const;
      await screen.swipe({ from: { x, y: again - 120 }, to: { x, y: again - 320 }, duration: 900 });
      reach = await atRest(send);
    }
    expect(reach.y + reach.height, `Send invite is above the keyboard (top ${again})`).toBeLessThanOrEqual(again);
    await send.tap();
    await expect(screen.getByText(EMAIL + ' joins as member.').first()).toBeVisible();
  },
);
