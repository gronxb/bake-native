import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';

// tests/dialog-clicks: the overlay of an open transform-centered alert dialog is over the page button "Behind",
// so a click where "Behind" is drawn is the overlay's (Chromium is the reference). The dialog's own
// buttons are in scenarios/dialog-clicks/clicks.e2e.ts.

test(
  "an open alert dialog's overlay keeps a click from the page button under it",
  {
    tags: scenarioTags('dialog-clicks-react'),
    ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'dialog-clicks-react');
    const title = screen.getByText('Delete the file?');
    // Where "Behind" is, before the dialog hides the page from assistive technology.
    const behind = await screen.getByRole('button', 'Behind').boundingBox();
    await screen.getByRole('button', 'Delete file').tap();
    await expect(title).toBeVisible();
    await screen.tapAt({ x: behind.x + behind.width / 2, y: behind.y + behind.height / 2 });
    await expect(title).toBeVisible();
    await screen.getByRole('button', 'Cancel').tap();
    await expect(title).toBeHidden();
    await expect(screen.getByText('Behind pressed 0')).toBeVisible();
  },
);
