import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/layout-events/react: a Pressable 85.25 × 24.5 px, 2.5 px from the left and 1.25 px below a
// 12.5 px spacer, inside a box with 7.25 px of padding and a 3 px border, itself inside a scrolling
// box. Its onLayout writes "x,y,width,height" and counts the events on screen.
test(
  'onLayout reports the border box relative to its parent on mount and when a listener is attached',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    // From the parent's border box: 3 + 7.25 + 2.5 across, 3 + 7.25 + 12.5 + 1.25 down, fractions kept.
    const frame = '12.75,24,85.25,24.5';
    await expect(screen.getByText(frame, { exact: true })).toBeVisible();
    await expect(screen.getByText('Events 1', { exact: true })).toBeVisible();
    // A press scales the box while it is held (`:active`): a transform is not a layout change, so
    // the next event is the one a newly attached listener gets, with the same box.
    await screen.getByRole('button', 'Measure').tap();
    const toggle = screen.getByRole('button', 'Toggle listener');
    await toggle.tap();
    await toggle.tap();
    await expect(screen.getByText('Events 2', { exact: true })).toBeVisible();
    await expect(screen.getByText(frame, { exact: true })).toBeVisible();
  },
);
