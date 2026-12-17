import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectExpanded, expectLiveStatus } from '../../support/a11y.ts';
import { only } from '../../support/platform.ts';

// tests/a11y-overlays (Octane and React): hardware-keyboard interaction accessibility across
// Chromium, macOS, and Windows:
// - Modal dialog Tab / Shift+Tab focus trap wrapping inside aria-modal="true" (skipping disabled
//   controls, never escaping to background) and Escape restoring trigger focus.
// - Roving arrow-key / Home / End navigation on Tabs, RadioGroup, and Menu (wrapping and skipping
//   disabled items), updating focus, selected/checked/expanded states, and polite live status.
const HARDWARE_KEYBOARD = only(
  ['web', 'macos', 'windows'],
  'drives modal Tab focus trapping and roving arrow-key navigation with a hardware keyboard',
);

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  const renderer = id === 'a11y-overlays' ? 'octane' : 'react';

  test(
    `${renderer} modal dialog traps Tab and Shift+Tab focus inside and skips disabled controls`,
    { tags: scenarioTags(id), ...HARDWARE_KEYBOARD },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const trigger = screen.getByRole('button', 'Open dialog');
      const actions = screen.getByRole('button', 'Actions');
      await trigger.tap();

      const cancel = screen.getByRole('button', 'Cancel');
      const archive = screen.getByRole('button', 'Archive');
      const send = screen.getByRole('button', 'Send');
      await expect(archive).toBeDisabled();
      await expect(cancel).toBeFocused();
      await expect(screen.getByText('dialog focus: Cancel', { exact: true })).toBeVisible();

      // Forward Tab skips disabled Archive and wraps from Send back to Cancel without escaping.
      await cancel.press('Tab');
      await expect(send).toBeFocused();
      await expect(screen.getByText('dialog focus: Send', { exact: true })).toBeVisible();

      await send.press('Tab');
      await expect(cancel).toBeFocused();
      await expect(trigger).not.toBeFocused();
      await expect(actions).not.toBeFocused();
      await expect(screen.getByText('dialog focus: Cancel', { exact: true })).toBeVisible();

      // Reverse Shift+Tab wraps backward from Cancel to Send, then back to Cancel.
      await cancel.press('Shift+Tab');
      await expect(send).toBeFocused();
      await expect(screen.getByText('dialog focus: Send', { exact: true })).toBeVisible();

      await send.press('Shift+Tab');
      await expect(cancel).toBeFocused();

      // Escape closes modal and restores focus to trigger.
      await cancel.press('Escape');
      await expect(cancel).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(screen.getByText('focus: Open dialog', { exact: true })).toBeVisible();
      await expectLiveStatus(screen, platform, 'Dialog dismissed');
    },
  );

  test(
    `${renderer} roving focus navigates Tabs, RadioGroup and Menu with arrow keys and Home/End`,
    { tags: scenarioTags(id), ...HARDWARE_KEYBOARD },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      // 1. Tabs roving focus (ArrowRight/ArrowLeft/Home/End, skipping disabled Archived, wrapping).
      const overview = screen.getByRole('tab', 'Overview');
      const activity = screen.getByRole('tab', 'Activity');
      const settings = screen.getByRole('tab', 'Settings');
      await overview.tap();
      await expect(overview).toBeFocused();
      await expect(overview).toBeSelected();

      await overview.press('ArrowRight');
      await expect(activity).toBeFocused();
      await expect(activity).toBeSelected();
      await expect(overview).not.toBeSelected();
      await expect(screen.getByText('Activity panel')).toBeVisible();
      await expectLiveStatus(screen, platform, 'Tab: Activity');

      // Skips disabled Archived -> lands on Settings.
      await activity.press('ArrowRight');
      await expect(settings).toBeFocused();
      await expect(settings).toBeSelected();
      await expect(screen.getByText('Settings panel')).toBeVisible();
      await expectLiveStatus(screen, platform, 'Tab: Settings');

      // Wraps from Settings -> Overview; ArrowLeft wraps back -> Settings; Home -> Overview; End -> Settings.
      await settings.press('ArrowRight');
      await expect(overview).toBeFocused();
      await expect(overview).toBeSelected();

      await overview.press('ArrowLeft');
      await expect(settings).toBeFocused();
      await expect(settings).toBeSelected();

      await settings.press('Home');
      await expect(overview).toBeFocused();
      await expect(overview).toBeSelected();

      await overview.press('End');
      await expect(settings).toBeFocused();
      await expect(settings).toBeSelected();

      // 2. RadioGroup roving focus (ArrowRight/ArrowDown/ArrowUp/Home/End, skipping disabled Legacy).
      const free = screen.getByRole('radio', 'Free');
      const pro = screen.getByRole('radio', 'Pro');
      const enterprise = screen.getByRole('radio', 'Enterprise');
      await free.tap();
      await expect(free).toBeFocused();
      await expect(free).toBeChecked();

      await free.press('ArrowRight');
      await expect(pro).toBeFocused();
      await expect(pro).toBeChecked();
      await expect(free).not.toBeChecked();
      await expectLiveStatus(screen, platform, 'Plan: Pro');

      // Skips disabled Legacy -> lands on Enterprise.
      await pro.press('ArrowDown');
      await expect(enterprise).toBeFocused();
      await expect(enterprise).toBeChecked();
      await expect(pro).not.toBeChecked();
      await expectLiveStatus(screen, platform, 'Plan: Enterprise');

      // Wraps forward to Free, backward to Enterprise.
      await enterprise.press('ArrowRight');
      await expect(free).toBeFocused();
      await expect(free).toBeChecked();

      await free.press('ArrowUp');
      await expect(enterprise).toBeFocused();
      await expect(enterprise).toBeChecked();

      // 3. Menu roving focus (ArrowDown opens, ArrowDown/ArrowUp/Home/End skip disabled Delete, Enter selects).
      const actions = screen.getByRole('button', 'Actions');
      await expectExpanded(actions, platform, false);
      await actions.press('ArrowDown');
      const copy = screen.getByRole('menuitem', 'Copy');
      const paste = screen.getByRole('menuitem', 'Paste');
      await expect(copy).toBeVisible();
      await expectExpanded(actions, platform, true);
      await expect(copy).toBeFocused();

      await copy.press('ArrowDown');
      await expect(paste).toBeFocused();

      // Skips disabled Delete -> wraps back to Copy.
      await paste.press('ArrowDown');
      await expect(copy).toBeFocused();

      await copy.press('End');
      await expect(paste).toBeFocused();

      await paste.press('Home');
      await expect(copy).toBeFocused();

      await copy.press('ArrowDown');
      await expect(paste).toBeFocused();
      await paste.press('Enter');
      await expect(paste).toHaveCount(0);
      await expectExpanded(actions, platform, false);
      await expect(actions).toBeFocused();
      await expectLiveStatus(screen, platform, 'Action: Paste');
    },
  );
}
