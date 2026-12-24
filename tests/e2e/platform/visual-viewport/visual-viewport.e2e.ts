import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/visual-viewport/react, with a text field in focus (the initial viewport is the common test,
// scenarios/visual-viewport):
//  - iOS & Android: focusing the text field opens the software keyboard, shrinking
//    the visible height by >= 120px and firing keyboard frame events; dismissing restores it.
//  - Web & desktop: a hardware keyboard covers nothing, so focus leaves the visible area as it was.

// The page reads a new height in every frame while the keyboard slides in. A height that stays the same
// this long is the last one; the page rests only after it.
const SAME_HEIGHT_MS = 500;

async function expectOpenKeyboard(screen: Fixtures['screen']) {
  let height = Number.NaN;
  let since = 0;
  await expect
    .poll(
      async () => {
        const text = await screen.getByText(/^vv kb: \d+$/).textContent();
        const now = Number(/^vv kb: (\d+)$/.exec(text ?? '')?.[1]);
        if (now !== height) {
          height = now;
          since = Date.now();
        }
        return Date.now() - since >= SAME_HEIGHT_MS ? height : 0;
      },
      { message: 'the last keyboard height' },
    )
    .toBeGreaterThanOrEqual(120);
  await atRest(screen.getByRole('button', 'Dismiss'));
}

test(
  'focusing the field leaves the visible area unchanged where no soft keyboard opens',
  {
    tags: scenarioTags('visual-viewport'),
    ...only(
      ['web', 'macos', 'windows'],
      'a hardware keyboard: focusing a field opens no soft keyboard, so the visible area must not resize',
    ),
  },
  async ({ app, platform, screen }: Fixtures) => {
    await openScenario({ app, platform }, 'visual-viewport');
    await expect(screen.getByText('focused: no')).toBeVisible();
    const size = `vv size: ${VIEWPORT.width}x${VIEWPORT.height}`;
    await screen.getByText(size).waitFor();

    await screen.getByRole('textbox', 'Message').tap();

    await expect(screen.getByText('focused: yes')).toBeVisible();
    await expect(screen.getByRole('textbox', 'Message')).toBeFocused();
    await expect(screen.getByText(size)).toBeVisible();
    await expect(screen.getByText('vv resizes: 0')).toBeVisible();
    await expect(screen.getByText('vv kb: 0')).toBeVisible();
  },
);

test(
  'The visible area shrinks when keyboard opens and restores when dismissed (mobile)',
  {
    tags: scenarioTags('visual-viewport'),
    ...only(['ios', 'android'], 'opens the software keyboard and reads how far it shrinks the visible area'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'visual-viewport');

    await expect(
      platform === 'ios' ? screen.getByText('Visual viewport').last() : screen.getByRole('heading', 'Visual viewport'),
    ).toBeVisible();
    await expect(screen.getByText('vv scale: 1')).toBeVisible();
    await expect(screen.getByText('vv kb: 0')).toBeVisible();
    await expect(screen.getByText('vv resizes: 0')).toBeVisible();

    const sizeText = await screen.getByText(/^vv size: \d+x\d+$/).textContent();
    expect(sizeText).toMatch(/^vv size: \d+x\d+$/);

    // Focus the Message input to bring up the software keyboard.
    await screen.getByRole('textbox', 'Message').tap();
    await expectKeyboardWindow(device!, 'Message tapped');
    await expect(screen.getByText(/^vv resizes: [1-9]\d*$/)).toBeVisible();

    await expectOpenKeyboard(screen);
    await expect(screen.getByText(sizeText!)).toBeHidden();

    // Dismiss the keyboard and verify the visible area restores.
    await screen.getByRole('button', 'Dismiss').tap();
    if (platform === 'android') {
      const afterDismiss = await screen.getByText(/^vv kb: \d+$/).textContent();
      const remaining = Number(/^vv kb: (\d+)$/.exec(afterDismiss ?? '')?.[1] ?? '0');
      if (remaining > 2) {
        await device.back();
      }
    }

    await expect(screen.getByText(/^vv kb: [012]$/)).toBeVisible();
    await expect(screen.getByText(sizeText!)).toBeVisible();
    await expect(screen.getByText(/^vv resizes: ([2-9]|[1-9]\d+)$/)).toBeVisible();
  },
);

test(
  'scrolling the page dismisses the software keyboard and restores the visible area (mobile)',
  {
    tags: scenarioTags('visual-viewport'),
    ...only(['ios', 'android'], 'opens the software keyboard and drags the page to put it away'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'visual-viewport');

    await expect(
      platform === 'ios' ? screen.getByText('Visual viewport').last() : screen.getByRole('heading', 'Visual viewport'),
    ).toBeVisible();
    await expect(screen.getByText('focused: no')).toBeVisible();
    await expect(screen.getByText('vv kb: 0')).toBeVisible();

    await screen.getByRole('textbox', 'Message').tap();
    await expectKeyboardWindow(device!, 'Message tapped');
    await expect(screen.getByText('focused: yes')).toBeVisible();
    await expect(screen.getByText(/^vv resizes: [1-9]\d*$/)).toBeVisible();
    await expectOpenKeyboard(screen);

    // Drag-scrolling the page must dismiss the soft keyboard, blur the field, and restore the visible area.
    if (platform === 'android') {
      // Start the swipe inside the visible page region above the software keyboard (a full-screen
      // directional swipe starts inside the IME window on Android) and keep the drag short/slow
      // so the metric rows stay scrolled in view without flinging off the top.
      const headingBox = await screen.getByRole('heading', 'Visual viewport').boundingBox();
      const focusedBox = await screen.getByText('focused: yes').boundingBox();
      if (headingBox && focusedBox) {
        const x = Math.round(focusedBox.x + Math.min(focusedBox.width / 2, 100));
        const startY = Math.round(focusedBox.y + focusedBox.height / 2);
        const dragDist = Math.max(48, Math.round((focusedBox.y - headingBox.y) * 0.35));
        await screen.swipe({
          from: { x, y: startY },
          to: { x, y: startY - dragDist },
          duration: 500,
        });
      } else {
        await screen.swipe({ direction: 'up' });
      }
    } else {
      await screen.swipe({ direction: 'down' });
      // The page coasts on after the finger, so what is in view counts only once it rests. This row stays on
      // the screen over the whole way of the page.
      await atRest(screen.getByText('Scroll item 5'));
      // Scroll back to the top metrics so `focused: no` and `vv kb: 0` are back in view.
      if ((await screen.getByText('focused: no').count()) === 0) {
        await screen.swipe({ direction: 'up' });
      }
    }
    await expect(screen.getByText('focused: no')).toBeVisible();
    await expect(screen.getByText(/^vv kb: [012]$/)).toBeVisible();
  },
);
