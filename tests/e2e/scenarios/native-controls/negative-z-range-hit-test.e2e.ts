import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, tapsAtPoint } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// tests/controls: a `z-index: -1` `<input type="range">` placed behind a front opaque card and
// button in the same positioned container must never steal taps or drags from the front elements.

test(
  'front cover card and button block touches from a z-index -1 range input behind them',
  { tags: scenarioTags('native-controls') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'native-controls');
    const mobile = isMobile(platform);

    const frontCard = screen.getByText('Front cover card');
    const frontButton = screen.getByRole('button', 'Front cover button');
    const rangeStatus = screen.getByText('Behind range: 20');
    const clickStatus = screen.getByText('Front cover clicks: 0');
    await scrollPageUntilVisible(screen, mobile, frontButton);

    await expect(rangeStatus).toBeVisible();
    await expect(clickStatus).toBeVisible();
    await expect(frontCard).toBeVisible();
    await expect(frontButton).toBeVisible();

    // Tapping the front button sitting over the right side of the behind range must click the
    // button and leave the z-index: -1 range untouched.
    await frontButton.tap();
    await expect(screen.getByText('Front cover clicks: 1')).toBeVisible();
    await expect(screen.getByText('Behind range: 20')).toBeVisible();

    // Tapping and dragging directly across the plain non-interactive front card must never fall
    // through to the z-index: -1 range slider behind it.
    if (tapsAtPoint(platform)) {
      const cardBox = await frontCard.boundingBox();
      const midY = cardBox.y + cardBox.height / 2;
      await screen.tapAt({ x: cardBox.x + cardBox.width * 0.75, y: midY });
      await screen.swipe({
        from: { x: cardBox.x + cardBox.width * 0.15, y: midY },
        to: { x: cardBox.x + cardBox.width * 0.9, y: midY },
        duration: 250,
      });
      await expect(screen.getByText('Behind range: 20')).toBeVisible();
      await expect(screen.getByText('Front cover clicks: 1')).toBeVisible();

      const btnBox = await frontButton.boundingBox();
      await screen.tapAt({ x: btnBox.x + btnBox.width / 2, y: btnBox.y + btnBox.height / 2 });
      await expect(screen.getByText('Front cover clicks: 2')).toBeVisible();
      await expect(screen.getByText('Behind range: 20')).toBeVisible();
    }
  },
);
