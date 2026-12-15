import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, only } from '../../support/platform.ts';

// examples/react-shadcn, the "Edit summary" confirmation: the platform's close request closes the
// dialog, not the screen under it, keeps the setting and returns the focus to the trigger.
test(
  "the platform's close request closes the summary dialog and keeps the setting",
  {
    tags: [...scenarioTags('react-shadcn'), 'a11y'],
    ...only(
      ['android', 'web', 'macos', 'windows'],
      "sends the platform's close request: Escape on a hardware keyboard, Back on Android (iOS has only VoiceOver's scrub)",
    ),
    timeout: 90000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    const edit = screen.getByRole('button', 'Edit summary');
    await edit.tap();
    const cancel = screen.getByRole('button', 'Cancel');
    await expect(cancel).toBeVisible();
    if (isMobile(platform)) await device!.back();
    // A hardware keyboard: Escape goes to the control that has the focus, the dialog's first button.
    else await cancel.press('Escape');
    await expect(cancel).toBeHidden();
    await expect(screen.getByText('Pause weekly summary?')).toBeHidden();
    // The screen is still the one in front, its setting as it was.
    await expect(screen.getByText('Notifications', { exact: true })).toBeVisible();
    await expect(screen.getByText('Enabled', { exact: true })).toBeVisible();
    await expect(screen.getByText('Paused', { exact: true })).toHaveCount(0);
    if (!isMobile(platform)) await expect(edit).toBeFocused();
  },
);
