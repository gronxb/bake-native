import { expect, test } from 'e2e';
import { openScenario, scenarioTags, type Fixtures } from '../../scenarios.ts';
import { MODULE_PATTERNS, verifyModule } from '../../support/registry-modules/helpers.ts';

test(
  'hinge reports a valid reading or an unavailable sensor',
  { tags: scenarioTags('registry-modules') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'hinge', MODULE_PATTERNS.hinge);
  },
);

for (const id of ['registry-modules', 'registry-modules-react'] as const) {
  test(
    `${id} keeps pane state when switching between overlay and split`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('fold-demo').tap();
      const count = screen.getByTestId('fold-count');
      const mode = screen.getByTestId('fold-mode');
      const axis = screen.getByTestId('fold-axis');
      await expect(axis).toHaveText(/^(Overlay|Fold (horizontal|vertical))$/);
      await count.tap();
      await screen.getByTestId('fold-switch').tap();
      await screen.getByTestId('fold-restore').tap();
      await expect(axis).toHaveText(/^(Single|(Fold )?(horizontal|vertical))$/);
      await expect(count).toHaveText('Count 1');
      await count.tap();
      await expect(count).toHaveText('Count 2');
      const pane = await count.boundingBox();
      expect(pane.width).toBeGreaterThan(0);
      expect(pane.height).toBeGreaterThan(0);
      await mode.tap();
      await expect(axis).toHaveText(/^(Overlay|Fold (horizontal|vertical))$/);
      await expect(count).toHaveText('Count 2');
    },
  );
}
