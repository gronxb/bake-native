import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';

for (const scenario of ['drag-card', 'drag-card-react'] as const)
  test(
    scenario + ' snaps back on short drag, advances on long drag, and resets cleanly',
    { tags: scenarioTags(scenario), ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scenario);

      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();
      await expect(screen.getByText('Drag the card').first()).toBeVisible();

      const cardLoc = screen.getByTestId('top-card').first();
      const box = (await cardLoc.boundingBox())!;
      const size = cssBox(box, await cssScale(platform, device));
      expect(size.width).toBeGreaterThan(200);
      expect(size.height).toBeGreaterThan(250);

      const cx = box.x + box.width * 0.5;
      const cy = box.y + box.height * 0.5;
      // The card is 280 CSS px wide; Android boundingBox/swipe coordinates are in physical pixels
      // while web and iOS use CSS px / points, so scale CSS-px swipe distances by box.width / 280.
      const scale = box.width / 280;

      // 1) Short slow drag (< 120 CSS px, low velocity): snaps back to Card 1 without advancing.
      await screen.swipe({
        from: { x: cx, y: cy },
        to: { x: cx + 55 * scale, y: cy },
        duration: 600,
      });
      await expect(screen.getByText(/^Back \(/).first()).toBeVisible();
      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();

      // Let the 260ms snap-back transition settle, then verify the card returned near center.
      await new Promise((r) => setTimeout(r, 400));
      const afterSnap = (await cardLoc.boundingBox())!;
      expect(Math.abs(afterSnap.x - box.x)).toBeLessThan(20 * scale);

      // 2) Long drag (> 120 CSS px): flings Lisbon away and advances to Card 2 (Kyoto).
      await screen.swipe({
        from: { x: cx - 50 * scale, y: cy },
        to: { x: cx + 130 * scale, y: cy },
        duration: 350,
      });
      await expect(screen.getByText(/^Kept Lisbon/).first()).toBeVisible();
      await expect(screen.getByText(/^Card 2/).first()).toBeVisible({ timeout: 5000 });

      // 3) Reset button restores Card 1 cleanly.
      await screen.getByText('Start over').first().tap();
      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();
      await expect(screen.getByText('Drag the card').first()).toBeVisible();
    },
  );
