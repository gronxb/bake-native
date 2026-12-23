import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

function sample(file: string) {
  const { data, width, height } = PNG.sync.read(readFileSync(file));
  const pixel = (x: number) => {
    const i = 4 * (Math.floor(height / 2) * width + Math.floor((x * width) / 180));
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { before: pixel(30), left: pixel(86), right: pixel(94), after: pixel(150) };
}

test(
  'generated grid items and the backdrop repaint when the parent class changes',
  { tags: [...scenarioTags('mount-listener-react'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'mount-listener-react');
    const strip = screen.getByTestId('paint-strip');
    await expect(strip).toBeVisible();
    const on = sample(await strip.screenshot('filtered-grid'));
    // A gray ::before and a green ::after bracket a black-white edge softened by the glass.
    for (const channel of on.before) {
      expect(channel).toBeGreaterThan(35);
      expect(channel).toBeLessThan(80);
    }
    expect(on.after[1]).toBeGreaterThan(175);
    expect(on.after[0]).toBeLessThan(85);
    expect(on.after[2]).toBeLessThan(170);
    for (const channel of on.left) {
      expect(channel).toBeGreaterThan(30);
      expect(channel).toBeLessThan(125);
    }
    for (const channel of on.right) {
      expect(channel).toBeGreaterThan(130);
      expect(channel).toBeLessThan(225);
    }

    await screen.getByRole('button', 'Toggle var width').tap();
    await expect(screen.getByText('Theme: red, width: 160px')).toBeVisible();
    const off = sample(await strip.screenshot('unfiltered-grid'));
    expect(off.before[0]).toBeGreaterThan(210);
    expect(off.before[1]).toBeLessThan(80);
    expect(Math.max(...off.left)).toBeLessThan(15);
    expect(Math.min(...off.right)).toBeGreaterThan(240);
  },
);
