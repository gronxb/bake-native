import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

const id = 'signal-style';

test(
  'a signal in style shows its first value, each change and its removal without a render',
  { tags: scenarioTags(id) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    const advance = screen.getByTestId('advance');
    for (const [label, whole, array, one] of [
      ['Initial styles', 60, 60, 80],
      ['Changed styles', 160, 160, 120],
      // Without the signal, the class and the base style show again.
      ['No signal style', 40, 200, 40],
    ] as const) {
      if (label !== 'Initial styles') await advance.tap();
      await expect(screen.getByText(label)).toBeVisible();
      // Calibrate physical pixels on mobile against the fixed-width button.
      const scale = (await advance.boundingBox())!.width / 200;
      for (const [name, width] of [
        ['whole', whole],
        ['array', array],
        ['one', one],
      ] as const) {
        const box = (await screen.getByTestId(name).boundingBox())!;
        expect(Math.abs(box.width / scale - width)).toBeLessThan(1);
        expect(Math.abs(box.height / scale - 20)).toBeLessThan(1);
      }
    }
    await screen.getByTestId('count').tap();
    await expect(screen.getByText('Bar renders: 1')).toBeVisible();
  },
);
