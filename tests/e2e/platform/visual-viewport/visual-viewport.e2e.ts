import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/visual-viewport/react, with a text field in focus (the initial viewport is the common test,
// scenarios/visual-viewport):
//  - iOS & Android: focusing the text field opens the software keyboard, shrinking
//    visualViewport.height by >= 120px and firing visualViewport `resize`; dismissing restores it.
//  - Web & desktop: a hardware keyboard covers nothing, so focus leaves visualViewport as it was.

test(
  'focusing the field leaves visualViewport unchanged where no soft keyboard opens',
  {
    tags: scenarioTags('visual-viewport'),
    ...only(
      ['web', 'macos', 'windows'],
      'a hardware keyboard: focusing a field opens no soft keyboard, so visualViewport must not resize',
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
  'visualViewport shrinks when keyboard opens and restores when dismissed (mobile)',
  {
    tags: scenarioTags('visual-viewport'),
    ...only(['ios', 'android'], 'opens the software keyboard and reads how far it shrinks visualViewport'),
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
    await expect(screen.getByText(/^vv resizes: [1-9]\d*$/)).toBeVisible();

    const kbText = await screen.getByText(/^vv kb: \d+$/).textContent();
    const kbMatch = /^vv kb: (\d+)$/.exec(kbText ?? '');
    expect(kbMatch, `expected keyboard height delta, got: ${kbText}`).not.toBeNull();
    expect(Number(kbMatch![1])).toBeGreaterThanOrEqual(120);

    // Dismiss the keyboard and verify visualViewport restores.
    await screen.getByRole('button', 'Dismiss').tap();
    if (platform === 'android') {
      const afterDismiss = await screen.getByText(/^vv kb: \d+$/).textContent();
      const remaining = Number(/^vv kb: (\d+)$/.exec(afterDismiss ?? '')?.[1] ?? '0');
      if (remaining > 2) {
        await device.back();
      }
    }

    await expect(screen.getByText(/^vv kb: [012]$/)).toBeVisible();
    await expect(screen.getByText(/^vv resizes: ([2-9]|[1-9]\d+)$/)).toBeVisible();
  },
);

test(
  'scrolling the page dismisses the software keyboard and restores visualViewport (mobile)',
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
    await expect(screen.getByText('focused: yes')).toBeVisible();
    await expect(screen.getByText(/^vv resizes: [1-9]\d*$/)).toBeVisible();
    const kbText = await screen.getByText(/^vv kb: \d+$/).textContent();
    expect(Number(/^vv kb: (\d+)$/.exec(kbText ?? '')?.[1] ?? '0')).toBeGreaterThanOrEqual(120);

    // Drag-scrolling the page must dismiss the soft keyboard, blur the field, and restore visualViewport.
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
      // Scroll back to the top metrics so `focused: no` and `vv kb: 0` are back in view.
      if ((await screen.getByText('focused: no').count()) === 0) {
        await screen.swipe({ direction: 'up' });
      }
    }
    await expect(screen.getByText('focused: no')).toBeVisible();
    await expect(screen.getByText(/^vv kb: [012]$/)).toBeVisible();
  },
);
