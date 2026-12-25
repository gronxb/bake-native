import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A stack between a row and a bar of the app (examples/brownfield-embed/stack, Beside.tsx). An open screen covers the
// box of its stack. The row and the bar stay where they were, and the bar still hears a press.
test(
  'an open screen leaves the views beside its stack alone',
  { tags: scenarioTags('screen-stack') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'screen-stack');
    await screen.getByText('Stack beside a bar', { exact: true }).tap();
    const row = screen.getByTestId('row-above');
    const bar = screen.getByTestId('bar-below');
    await expect(screen.getByText('List screen', { exact: true })).toBeVisible();
    await bar.tap();
    await expect(screen.getByText('Bar pressed 1', { exact: true }), 'the bar hears a press').toBeVisible();
    const rowBefore = (await row.boundingBox())!;
    const barBefore = (await bar.boundingBox())!;

    await screen.getByText('Open detail', { exact: true }).tap();
    await expect(screen.getByText('Detail screen', { exact: true })).toBeVisible();
    await expect(screen.getByText('List screen', { exact: true }), 'the screen below is covered').toBeHidden();
    await expect(row, 'the row above stays').toBeVisible();
    await expect(bar, 'the bar below stays').toBeVisible();
    expect((await row.boundingBox())!.y).toBeCloseTo(rowBefore.y, 0);
    expect((await bar.boundingBox())!.y).toBeCloseTo(barBefore.y, 0);
    const detail = (await screen.getByTestId('detail').boundingBox())!;
    expect(Math.abs(detail.y - (rowBefore.y + rowBefore.height)), 'the screen begins below the row').toBeLessThan(1.5);
    expect(Math.abs(detail.y + detail.height - barBefore.y), 'the screen ends at the bar').toBeLessThan(1.5);
    await bar.tap();
    await expect(screen.getByText('Bar pressed 2', { exact: true }), 'the bar hears a press beside it').toBeVisible();

    await screen.getByText('Close detail', { exact: true }).tap();
    await expect(screen.getByText('List screen', { exact: true })).toBeVisible();
    await expect(bar).toBeVisible();
    expect((await bar.boundingBox())!.y).toBeCloseTo(barBefore.y, 0);
  },
);
