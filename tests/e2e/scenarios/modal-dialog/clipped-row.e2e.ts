import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

const sizeOf = async (screen: Fixtures['screen'], id: string) =>
  /(\d+)x(\d+)/.exec((await screen.getByTestId(id).first().textContent()) ?? '')?.[0];

test(
  'a Modal opened from a clipped, moved row covers the window',
  { tags: scenarioTags('modal-dialog') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'modal-dialog');
    // The Modal of the page is the reference.
    await screen.getByRole('button', 'Open full modal').tap();
    await screen.getByRole('button', 'Measure full').tap();
    const window = await sizeOf(screen, 'full-rect');
    await screen.getByRole('button', 'Close full').tap();
    await expect(screen.getByText('Full modal open')).toBeHidden();

    await screen.getByRole('button', 'Open row modal').tap();
    await expect(screen.getByText('Row modal open')).toBeVisible();
    await expect(screen.getByTestId('row-size')).toHaveText(`row modal: ${window}`);
    // The button is at the end of the window, far outside the row.
    await screen.getByRole('button', 'Close row modal').tap();
    await expect(screen.getByText('Row modal open')).toBeHidden();
  },
);
