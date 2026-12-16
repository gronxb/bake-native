import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// examples/holo-cards/react: the pack also opens without a drag. "Tear seal" and "Draw cards" are
// buttons, for a keyboard, a switch or a screen reader; pack.e2e.ts opens the same pack with the
// pointer. (The Android pixel check of a tilted card's seams is holo-cards/tilted-seam.e2e.ts, in
// the standalone app's suite, where the `adb` fixture can hold a touch down and read the screen.)
test(
  'the pack opens from its Tear seal and Draw cards buttons and a picked card takes the stage',
  { tags: scenarioTags('holo-cards'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');

    await screen.getByRole('button', 'Tear seal').tap();
    await screen.getByRole('button', 'Draw cards').tap();
    const flip = screen.getByRole('button', 'Flip ↻');
    await expect(flip).toBeVisible();
    await flip.tap();
    await expect(screen.getByText(/Front/).first()).toBeVisible();
    await expect(screen.getByRole('button', 'Helix')).toBeVisible();

    // Switching cards updates the heading and keeps the card responsive.
    await screen.getByRole('button', 'Vesper').tap();
    await expect(screen.getByText('Vesper').first()).toBeVisible();
    await screen.getByRole('button', 'Helix').tap();
    await expect(screen.getByText('Helix').first()).toBeVisible();
  },
);
