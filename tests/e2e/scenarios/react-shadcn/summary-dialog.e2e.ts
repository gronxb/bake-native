import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

// examples/react-shadcn, the settings card (shadcn/ui Card, Button and Dialog as the shadcn CLI
// wrote them): "Edit summary" opens a confirmation over the page.
// - It is a modal dialog named by its title, with the focus inside.
// - A press on the dimmer and the confirmation each close it and return the focus to the trigger;
//   only the confirmation changes the setting.
// A browser and a desktop window say what the dialog is and where the focus is. A phone's
// accessibility tree lists the dialog's title, description and buttons, and not the focus.
// The platform's close request (Escape, Back) is in platform/react-shadcn/dialog-close-request.e2e.ts.

const TITLE = 'Pause weekly summary?';
const DESCRIPTION = 'Change when we send you an account summary.';

test(
  'the summary dialog is a modal dialog named by its title, with the focus inside',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await screen.getByRole('button', 'Edit summary').tap();
    const cancel = screen.getByRole('button', 'Cancel');
    await expect(cancel).toBeVisible();
    await expect(screen.getByText(TITLE)).toBeVisible();
    await expect(screen.getByText(DESCRIPTION)).toBeVisible();
    await expect(screen.getByRole('button', 'Pause summary')).toBeVisible();
    if (!isMobile(platform)) {
      const dialog = screen.getByRole('dialog', TITLE);
      await expect(dialog).toBeVisible();
      // The focus moves to the dialog's first control: the close button in its corner.
      await expect(dialog.getByRole('button').first()).toBeFocused();
    }
  },
);

test(
  'a press on the dimmer closes the summary dialog and keeps the setting',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    const edit = screen.getByRole('button', 'Edit summary');
    // A point of the page that is under the dimmer while the dialog is open, with nothing to press
    // under it: the press closes the dialog only if the dimmer over the page takes it.
    const heading = await screen.getByText('Notifications', { exact: true }).boundingBox();
    if (!heading) throw new Error('The card needs its heading on screen');
    await edit.tap();
    const cancel = screen.getByRole('button', 'Cancel');
    await expect(cancel).toBeVisible();
    await screen.tapAt({ x: heading.x + heading.width / 2, y: heading.y + heading.height / 2 });
    await expect(cancel).toBeHidden();
    await expect(screen.getByText(TITLE)).toBeHidden();
    await expect(screen.getByText('Enabled', { exact: true })).toBeVisible();
    await expect(screen.getByText('Paused', { exact: true })).toHaveCount(0);
    if (!isMobile(platform)) await expect(edit).toBeFocused();
  },
);

test(
  'the confirmation pauses the weekly summary and returns the focus to the trigger',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    const edit = screen.getByRole('button', 'Edit summary');
    await expect(screen.getByText('Enabled', { exact: true })).toBeVisible();
    await edit.tap();
    await screen.getByRole('button', 'Pause summary').tap();
    await expect(screen.getByText(TITLE)).toBeHidden();
    await expect(screen.getByText('Paused', { exact: true })).toBeVisible();
    await expect(screen.getByText('Enabled', { exact: true })).toHaveCount(0);
    if (!isMobile(platform)) await expect(edit).toBeFocused();
  },
);
