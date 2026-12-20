import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// The drags themselves are in platform/drag-card/drag-card.e2e.ts.
for (const scenario of ['drag-card', 'drag-card-react'] as const)
  test(
    scenario + ' shows the first card at full size and Start over keeps it',
    { tags: scenarioTags(scenario) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scenario);
      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();
      await expect(screen.getByText('Drag the card').first()).toBeVisible();
      const box = cssBox((await screen.getByTestId('top-card').first().boundingBox())!, await cssScale(platform, device));
      expect(box.width).toBeGreaterThan(200);
      expect(box.height).toBeGreaterThan(250);
      await screen.getByText('Start over').first().tap();
      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();
      await expect(screen.getByText('Drag the card').first()).toBeVisible();
    },
  );

for (const scenario of ['drag-card', 'drag-card-react'] as const)
  test(
    scenario + ' animates inline-only transform and opacity transition triggered by timer to completion',
    { tags: scenarioTags(scenario) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scenario);
      const track = screen.getByTestId('inline-kick-track').first();
      const target = screen.getByTestId('inline-kick-target').first();
      const trackBefore = (await track.boundingBox())!;
      const before = (await target.boundingBox())!;
      expect(cssBox(before, await cssScale(platform, device)).width).toBeGreaterThan(20);
      const scale = before.width / 48;
      expect(Math.abs(before.x - trackBefore.x)).toBeLessThan(6 * scale);

      await expect(screen.getByText('Inline idle').first()).toBeVisible();
      await screen.getByTestId('inline-kick-btn').first().tap();

      await expect(screen.getByText('Inline done: opacity,transform').first()).toBeVisible({ timeout: 5000 });
      await expect
        .poll(
          async () => {
            const t = (await track.boundingBox())!;
            const b = (await target.boundingBox())!;
            return b.x - t.x;
          },
          { timeout: 5000 },
        )
        .toBeGreaterThan(45 * scale);
    },
  );
