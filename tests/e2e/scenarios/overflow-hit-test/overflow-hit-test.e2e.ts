import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A child positioned outside its `overflow: visible` parent box overlapping an earlier sibling
// behind must receive taps instead of falling through to the sibling behind. Conversely, when
// the parent has `overflow: hidden`, taps in the clipped region must still reach the sibling behind.
test(
  'tapping an overflowing child hits the child instead of the sibling behind, while overflow: hidden still clips',
  { tags: scenarioTags('close-watcher-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await expect(screen.getByText('Overflow child: 0, Back sibling: 0')).toBeVisible();
    await expect(screen.getByText('Clipped child: 0, Behind clipped: 0')).toBeVisible();

    await screen.getByRole('button', 'Overflow child').tap();
    await expect(screen.getByText('Overflow child: 1, Back sibling: 0')).toBeVisible();

    await screen.getByRole('button', 'Behind clipped').tap();
    await expect(screen.getByText('Clipped child: 0, Behind clipped: 1')).toBeVisible();
  },
);
