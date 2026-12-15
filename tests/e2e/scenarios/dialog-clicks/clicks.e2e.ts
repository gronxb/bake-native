import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/dialog-clicks: a Radix alert dialog whose card is centered by
// `transform: translate(-50%, -50%)`, as shadcn/ui draws it. Chromium is the reference: a click
// where a button of the card is drawn runs its handler, and the overlay keeps a click from the
// page button under it. A host's own pointer path (AppKit's hit test of the views, then their
// mouse handling) once took the views where their layout put them, before the transform, so no
// button of the card took a click.

test(
  'the buttons of an open alert dialog run their handlers, and its overlay keeps clicks from the page',
  { tags: scenarioTags('dialog-clicks-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'dialog-clicks-react');
    const log = (entries: string) => screen.getByText(`Log: ${entries}`);
    const title = screen.getByText('Delete the file?');
    await expect(log('empty')).toBeVisible();
    // Where the page button "Behind" is, before the dialog hides the page from assistive technology.
    const behind = await screen.getByRole('button', 'Behind').boundingBox();
    await screen.getByRole('button', 'Delete file').tap();
    await expect(title).toBeVisible();

    // The overlay is over "Behind": the click is the overlay's, and the dialog stays open.
    await screen.tapAt({ x: behind.x + behind.width / 2, y: behind.y + behind.height / 2 });
    await expect(title).toBeVisible();
    await screen.getByRole('button', 'Plain button').tap();
    await screen.getByRole('button', 'Cancel').tap();
    // The log is in the page, which assistive technology reads again once the dialog is gone: one
    // open and one close, with the plain button and Cancel between them and no press on "Behind".
    await expect(log('opened, plain, cancel, closed')).toBeVisible();
    await expect(screen.getByText('Behind pressed 0')).toBeVisible();
    await expect(title).toBeHidden();

    await screen.getByRole('button', 'Delete file').tap();
    await screen.getByRole('button', 'Continue').tap();
    await expect(log('opened, plain, cancel, closed, opened, action, closed')).toBeVisible();
    await expect(title).toBeHidden();
  },
);
