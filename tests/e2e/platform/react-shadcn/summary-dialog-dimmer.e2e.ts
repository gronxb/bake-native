import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';

// examples/react-shadcn, the settings card: a press on the dimmer of the "Edit summary" confirmation
// closes it, returns the focus to the trigger and keeps the setting. The rest of the dialog is in
// scenarios/react-shadcn/summary-dialog.e2e.ts.

const TITLE = 'Pause weekly summary?';

test(
  'a press on the dimmer closes the summary dialog and keeps the setting',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 90000, ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE) },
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
