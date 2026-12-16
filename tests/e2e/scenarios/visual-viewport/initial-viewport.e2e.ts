import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/visual-viewport/react: before any keyboard, window.visualViewport is the whole viewport at
// scale 1, what the first render read is what it still reports, and no `resize` has fired.
//  - Web and desktop: the suite fixes the viewport (the Chromium viewport, the content area of the
//    desktop host's window), so the size is exactly VIEWPORT.
//  - iOS and Android: the device decides the size.
// What a keyboard does to it is in platform/visual-viewport.
test(
  'the initial visualViewport is the whole viewport at scale 1 with no keyboard inset',
  { tags: scenarioTags('visual-viewport') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'visual-viewport');
    await expect(
      // The iOS Brownfield host titles its navigation bar with the same words.
      platform === 'ios' ? screen.getByText('Visual viewport').last() : screen.getByRole('heading', 'Visual viewport'),
    ).toBeVisible();
    const size = isMobile(platform)
      ? String(await screen.getByText(/^vv size: \d+x\d+$/).textContent()).replace('vv size: ', '')
      : `${VIEWPORT.width}x${VIEWPORT.height}`;

    await expect(screen.getByText(`vv size: ${size}`)).toBeVisible();
    await expect(screen.getByText(`initial: ${size} s=1`)).toBeVisible();
    await expect(screen.getByText('vv scale: 1')).toBeVisible();
    await expect(screen.getByText('vv resizes: 0')).toBeVisible();
    await expect(screen.getByText('vv kb: 0')).toBeVisible();
  },
);
