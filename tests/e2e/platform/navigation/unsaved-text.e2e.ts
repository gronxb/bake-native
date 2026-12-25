import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { osMajor } from '../../support/os-version.ts';
import { only } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe } from '../../support/scroll.ts';

// The note of the Native screen stack example (examples/brownfield-embed/stack): the screen has `preventDismiss`
// while it holds text. Each way back that the system has must leave the screen, its text and its focus alone.
for (const way of ['system back', 'header button'] as const) {
  test(
    `a native back by ${way} asks before a screen with unsaved text goes`,
    {
      tags: scenarioTags('screen-stack'),
      timeout: 120000,
      ...only(['ios', 'android'], 'no native stack elsewhere'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      const gestures = device!.unstable_raw.client.interactions;
      // Android 9 has no back gesture. There the system's way back is the Back key.
      const swipes = platform === 'ios' || (await osMajor(device!.unstable_raw)) >= 10;
      async function back() {
        if (way === 'header button') {
          if (platform === 'ios') await screen.getByRole('navigation').getByRole('button').first().tap();
          else await screen.getByRole('button', 'Navigate up').tap();
        } else if (swipes) await gestures.gesture({ kind: 'swipe', preset: 'right-edge' });
        else await device!.back();
      }

      await openScenario({ app, device, platform }, 'screen-stack');
      await screen.getByText('Notes', { exact: true }).tap();
      const field = screen.getByRole('textbox', 'Note text');
      const asks = screen.getByText('Discard the text?', { exact: true });

      // Control: a note without text goes by the same way.
      await screen.getByText('Write a note', { exact: true }).tap();
      await expect(field).toBeVisible();
      await back();
      await expect(screen.getByText('Notes closed 1', { exact: true }), 'this way back works').toBeVisible();

      await screen.getByText('Write a note', { exact: true }).tap();
      await field.tap();
      await field.pressSequentially('draft');
      // On Android the first back would only close the keyboard.
      if (platform === 'android') await device!.dismissKeyboard();
      await expect(field).toBeFocused();
      await back();
      await expect(asks, 'the app asks').toBeVisible();
      await expect(field, 'the text is still there').toHaveValue('draft');
      await expect(field, 'the field keeps the focus').toBeFocused();
      await expect(screen.getByText('Tried to leave 1 times', { exact: true }), 'told once').toBeVisible();

      await screen.getByText('Keep', { exact: true }).tap();
      await expect(asks).toBeHidden();
      // It taps the field itself. A tap of our own right before would make a double tap, which selects the word.
      await field.pressSequentially(' more');
      await expect(field, 'the user types on').toHaveValue('draft more');
      if (platform === 'android') await device!.dismissKeyboard();

      await back();
      await expect(screen.getByText('Tried to leave 2 times', { exact: true }), 'a new try tells again').toBeVisible();
      await screen.getByText('Discard', { exact: true }).tap();
      await expect(screen.getByText('Notes closed 2', { exact: true }), 'the app removed it, once').toBeVisible();
      await expect(field).toBeHidden();
    },
  );
}

test(
  'dragging a zoomed screen down asks before its unsaved text goes',
  {
    tags: scenarioTags('screen-stack'),
    timeout: 120000,
    ...only(['ios'], 'only UIKit lets the user drag a zoomed screen away'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    expect(await osMajor(device!.unstable_raw), 'the drag came with iOS 18').toBeGreaterThanOrEqual(18);
    await openScenario({ app, device, platform }, 'screen-stack');
    await screen.getByText('Notes', { exact: true }).tap();
    const field = screen.getByRole('textbox', 'Note text');
    const write = screen.getByText('Write a note that zooms', { exact: true });
    const drag = () => screen.swipe({ ...pageSwipe('up'), duration: PAGE_SWIPE_MS });

    // Control: the drag takes a note without text away.
    await write.tap();
    await expect(field).toBeVisible();
    await drag();
    await expect(screen.getByText('Notes closed 1', { exact: true }), 'the drag works').toBeVisible();

    await write.tap();
    await field.tap();
    await field.pressSequentially('draft');
    await drag();
    await expect(screen.getByText('Discard the text?', { exact: true }), 'the app asks').toBeVisible();
    await expect(field, 'the text is still there').toHaveValue('draft');
    await expect(screen.getByText('Tried to leave 1 times', { exact: true }), 'told once').toBeVisible();

    await screen.getByText('Discard', { exact: true }).tap();
    await expect(screen.getByText('Notes closed 2', { exact: true }), 'the app removed it, once').toBeVisible();
  },
);

test(
  'a long press on the back button cannot pass a screen with unsaved text',
  {
    tags: scenarioTags('screen-stack'),
    timeout: 120000,
    ...only(['ios'], 'only the back button of UIKit has a menu of the screens below'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'screen-stack');
    await screen.getByText('Notes', { exact: true }).tap();
    const field = screen.getByRole('textbox', 'Note text');
    const write = screen.getByText('Write a note', { exact: true });
    // The menu opens over the button, so the finger that lets go picks its first entry, the screen below.
    const holdBack = () => screen.getByRole('navigation').getByRole('button').first().longPress({ duration: 1000 });

    await write.tap();
    await field.tap();
    await field.pressSequentially('draft');
    await holdBack();
    await expect(screen.getByText('Discard the text?', { exact: true }), 'the app asks').toBeVisible();
    await expect(field, 'the text is still there').toHaveValue('draft');
    await expect(screen.getByText('Tried to leave 1 times', { exact: true }), 'told once').toBeVisible();
    // An open menu would take this tap.
    await screen.getByText('Discard', { exact: true }).tap();
    await expect(screen.getByText('Notes closed 1', { exact: true })).toBeVisible();

    // Control: over a note without text the same press leaves it.
    await write.tap();
    await expect(field).toBeVisible();
    await holdBack();
    await expect(screen.getByText('Notes closed 2', { exact: true }), 'a free screen goes').toBeVisible();
  },
);

test(
  'the system back asks before a routed screen with unsaved text goes',
  {
    tags: scenarioTags('screen-stack'),
    timeout: 120000,
    ...only(['ios', 'android'], 'no native stack elsewhere'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const { interactions } = device!.unstable_raw.client;
    // Android 9 has no back gesture. There the system's way back is the Back key.
    const swipes = platform === 'ios' || (await osMajor(device!.unstable_raw)) >= 10;
    const back = () => (swipes ? interactions.gesture({ kind: 'swipe', preset: 'right-edge' }) : device!.back());
    await openScenario({ app, device, platform }, 'screen-stack');
    const open = screen.getByText('Note in the router', { exact: true });
    const field = screen.getByRole('textbox', 'Routed note');

    // Control: a note without text goes.
    await open.tap();
    await expect(field).toBeVisible();
    await back();
    await expect(field, 'this way back works').toBeHidden();

    await open.tap();
    await field.tap();
    await field.pressSequentially('draft');
    // On Android the first back would only close the keyboard.
    if (platform === 'android') await device!.dismissKeyboard();
    await back();
    await expect(screen.getByText('Discard the text?', { exact: true }), 'the app asks').toBeVisible();
    await expect(field, 'the text is still there').toHaveValue('draft');
    await screen.getByText('Discard', { exact: true }).tap();
    await expect(field, 'the app itself removes the screen').toBeHidden();
    await expect(open).toBeVisible();
  },
);
