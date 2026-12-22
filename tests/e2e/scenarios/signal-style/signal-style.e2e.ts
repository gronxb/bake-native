import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

const id = 'signal-style';

test(
  'a signal in style shows its first value, each change and its removal without a render',
  { tags: scenarioTags(id) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    const advance = screen.getByTestId('advance');
    for (const [label, whole, array, one, moved] of [
      ['Initial styles', 60, 60, 80, 40],
      ['Changed styles', 160, 160, 120, 90],
      // Without the signal, the class and the base style show again.
      ['No signal style', 40, 200, 40, 0],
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
      // The signal is in one step of the transform. The other step stays when the signal has no value.
      const start = (await screen.getByTestId('one').boundingBox())!;
      const box = (await screen.getByTestId('moved').boundingBox())!;
      expect(Math.abs((box.x - start.x) / scale - moved)).toBeLessThan(1);
      expect(Math.abs(box.height / scale - 10)).toBeLessThan(1);
    }
    await screen.getByTestId('count').tap();
    await expect(screen.getByText('Bar renders: 1')).toBeVisible();
  },
);
