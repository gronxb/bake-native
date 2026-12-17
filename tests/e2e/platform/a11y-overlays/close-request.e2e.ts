import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectExpanded, expectLiveStatus } from '../../support/a11y.ts';
import { isMobile, only } from '../../support/platform.ts';

// tests/a11y-overlays (Octane and React): platform close request (Escape on web/desktop, system
// Back on Android) dismisses an open modal dialog or menu, restores focus to its trigger, flips
// aria-expanded back to false, and announces the dismissal in the polite live status region.
const CLOSE_REQUEST = only(
  ['android', 'web', 'macos', 'windows'],
  "sends the platform's close request: Escape on a hardware keyboard, Back on Android (iOS has neither)",
);

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  const renderer = id === 'a11y-overlays' ? 'octane' : 'react';

  test(
    `${renderer} close request dismisses modal dialog and menu, restoring focus and expanded state`,
    { tags: scenarioTags(id), ...CLOSE_REQUEST },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      // 1. Modal dialog: open -> Escape / Back -> closes, restores focus to trigger, updates live status.
      const openDialog = screen.getByRole('button', 'Open dialog');
      await openDialog.tap();
      const cancel = screen.getByRole('button', 'Cancel');
      await expect(cancel).toBeVisible();
      await expect(screen.getByText('dialog focus: Cancel', { exact: true })).toBeVisible();
      if (!isMobile(platform)) await expect(cancel).toBeFocused();

      if (isMobile(platform)) await device!.back();
      else await cancel.press('Escape');

      await expect(cancel).toHaveCount(0);
      await expect(screen.getByText('focus: Open dialog', { exact: true })).toBeVisible();
      await expectLiveStatus(screen, platform, 'Dialog dismissed');
      if (!isMobile(platform)) await expect(openDialog).toBeFocused();

      // 2. Menu: open -> Escape / Back -> closes, flips aria-expanded to false, restores trigger focus.
      const actions = screen.getByRole('button', 'Actions');
      await expectExpanded(actions, platform, false);
      await actions.tap();
      const copy = screen.getByRole('menuitem', 'Copy');
      await expect(copy).toBeVisible();
      await expectExpanded(actions, platform, true);
      if (!isMobile(platform)) await expect(copy).toBeFocused();

      if (isMobile(platform)) await device!.back();
      else await copy.press('Escape');

      await expect(copy).toHaveCount(0);
      await expectExpanded(actions, platform, false);
      await expect(screen.getByText('focus: Actions', { exact: true })).toBeVisible();
      await expectLiveStatus(screen, platform, 'Menu dismissed');
      if (!isMobile(platform)) await expect(actions).toBeFocused();
    },
  );
}
