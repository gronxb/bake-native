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
      const box = (await screen.getByTestId('top-card').first().boundingBox())!;
      expect(box.width).toBeGreaterThan(200);
      expect(box.height).toBeGreaterThan(250);
      await screen.getByText('Start over').first().tap();
      await expect(screen.getByText(/^Card 1/).first()).toBeVisible();
      await expect(screen.getByText('Drag the card').first()).toBeVisible();
    },
  );
