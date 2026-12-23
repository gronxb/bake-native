import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'each side of a shared edge presses its own button above a later sibling and the modal blocks outside drags',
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
    // The left button paints last, so a box that is too wide would give it these taps too. They stay
    // clear of the edge itself, whose exact pixel iOS can give to the left button (#702).
    await screen.tapAt({ x: right.x + right.width / 4, y });
    await expect(result).toHaveText('Right pressed');
    await screen.tapAt({ x: right.x - left.width / 4, y });
    await expect(result).toHaveText('Left pressed');
    await screen.tapAt({ x: right.x + right.width / 4, y });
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
