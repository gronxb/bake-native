import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'the shared edge hits the right button above a later sibling and the modal blocks outside drags',
  { tags: scenarioTags('a11y-overlays-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'a11y-overlays-react');
    const open = screen.getByTestId('stack-open');
    await open.tap();
    const result = screen.getByTestId('hit-result');
    const count = screen.getByTestId('stack-count');
    await expect(result).toHaveText('Ready to tap');
    const left = await screen.getByTestId('hit-left').boundingBox();
    const right = await screen.getByTestId('hit-right').boundingBox();
    expect(left.x + left.width).toBeCloseTo(right.x, 0);
    const y = right.y + right.height / 2;
    await screen.tapAt({ x: left.x + left.width / 2, y });
    await expect(result).toHaveText('Left pressed');
    // The left button paints last, so inclusive edges would give it both taps.
    await screen.tapAt({ x: right.x, y });
    await expect(result).toHaveText('Right pressed');
    await expect(count).toHaveText('Outside 0');
    const outside = { x: left.x / 2, y };
    await screen.swipe({ from: outside, to: { ...outside, y: y - 2 * left.height }, duration: 350 });
    await expect(count).toHaveText('Outside 0');
    await screen.tapAt(outside);
    await expect(count).toHaveText('Outside 1');
    await expect(result).toHaveText('Right pressed');
  },
);
