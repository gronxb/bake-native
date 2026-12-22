import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

for (const id of ['custom-properties', 'custom-properties-react'] as const) {
  test(
    `${id}: children inherit case-sensitive inline properties through updates and removal`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const advance = screen.getByTestId('advance');
      for (const [label, lower, upper] of [
        ['Initial', 60, 120],
        ['Changed', 160, 80],
        ['Fallback', 100, 40],
      ] as const) {
        if (label !== 'Initial') await advance.tap();
        await expect(screen.getByText(label + ' widths')).toBeVisible();
        // Calibrate physical pixels on mobile against the fixed-width button.
        const scale = (await advance.boundingBox())!.width / 200;
        for (const [name, width] of [
          ['lower', lower],
          ['upper', upper],
        ] as const) {
          const box = (await screen.getByTestId(name).boundingBox())!;
          expect(Math.abs(box.width / scale - width)).toBeLessThan(1);
        }
      }
    },
  );
}
