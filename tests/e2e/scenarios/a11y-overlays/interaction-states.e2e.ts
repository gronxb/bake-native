import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import {
  expectExpanded,
  expectLiveStatus,
  expectSwitchChecked,
  switchControl,
  tabControl,
} from '../../support/a11y.ts';
import { ariaRole, isMobile } from '../../support/platform.ts';

// tests/a11y-overlays (Octane and React): common five-platform interaction accessibility contracts
// beyond overlays.e2e.ts:
// - disclosure & menu trigger `aria-expanded` state transitions (`false` -> `true` -> `false`)
// - `aria-checked` transitions on ARIA checkbox and switch controls
// - `aria-selected` transitions on tabs and listbox options (plus calendar gridcells on web & Windows)
// - polite `aria-live="polite"` (`role="status"`) updates after each user interaction

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  const renderer = id === 'a11y-overlays' ? 'octane' : 'react';

  test(
    `${renderer} disclosure, menu expanded state, checkable controls, tab selection and live status`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      // Polite live status region starts with its initial announcement.
      await expectLiveStatus(screen, platform, 'Ready');

      // 1. Disclosure button: aria-expanded false -> true -> false + controlled panel + live status.
      const details = screen.getByRole('button', 'Details');
      const detailsPanel = screen.getByText('Keyboard and overlay details');
      await expectExpanded(details, platform, false);
      await expect(detailsPanel).toHaveCount(0);
      await details.tap();
      await expect(detailsPanel).toBeVisible();
      await expectExpanded(details, platform, true);
      await expectLiveStatus(screen, platform, 'Details: expanded');
      await details.tap();
      await expect(detailsPanel).toHaveCount(0);
      await expectExpanded(details, platform, false);
      await expectLiveStatus(screen, platform, 'Details: collapsed');

      // 2. Menu trigger: aria-expanded false -> true on open -> false on item activation + focus restore.
      const actions = screen.getByRole('button', 'Actions');
      await expectExpanded(actions, platform, false);
      await actions.tap();
      await expect(screen.getByRole('menuitem', 'Paste')).toBeVisible();
      await expectExpanded(actions, platform, true);
      await screen.getByRole('menuitem', 'Paste').tap();
      await expect(screen.getByRole('menuitem', 'Paste')).toHaveCount(0);
      await expectExpanded(actions, platform, false);
      await expectLiveStatus(screen, platform, 'Action: Paste');
      await expect(screen.getByText('focus: Actions', { exact: true })).toBeVisible();
      if (!isMobile(platform)) await expect(actions).toBeFocused();

      // 3. ARIA checkbox and switch: aria-checked transitions + live status updates.
      const checkbox = screen.getByRole('checkbox', 'Notifications');
      await expect(checkbox).not.toBeChecked();
      await checkbox.tap();
      await expect(checkbox).toBeChecked();
      await expectLiveStatus(screen, platform, 'Notifications: on');
      await checkbox.tap();
      await expect(checkbox).not.toBeChecked();
      await expectLiveStatus(screen, platform, 'Notifications: off');

      const toggleSwitch = switchControl(screen, platform, 'Compact view');
      await expectSwitchChecked(toggleSwitch, platform, false);
      await toggleSwitch.tap();
      await expectSwitchChecked(toggleSwitch, platform, true);
      await expectLiveStatus(screen, platform, 'Compact view: on');
      await toggleSwitch.tap();
      await expectSwitchChecked(toggleSwitch, platform, false);
      await expectLiveStatus(screen, platform, 'Compact view: off');

      // 4. Tabs: aria-selected transitions across tabs, disabled tab stays disabled, live status updates.
      const overview = tabControl(screen, platform, 'Overview');
      const activity = tabControl(screen, platform, 'Activity');
      const archived = tabControl(screen, platform, 'Archived');
      const settings = tabControl(screen, platform, 'Settings');
      await expect(overview).toBeSelected();
      await expect(activity).not.toBeSelected();
      await expect(archived).toBeDisabled();
      await expect(screen.getByText('Overview panel')).toBeVisible();

      await activity.tap();
      await expect(activity).toBeSelected();
      await expect(overview).not.toBeSelected();
      await expect(screen.getByText('Activity panel')).toBeVisible();
      await expectLiveStatus(screen, platform, 'Tab: Activity');

      await settings.tap();
      await expect(settings).toBeSelected();
      await expect(activity).not.toBeSelected();
      await expect(screen.getByText('Settings panel')).toBeVisible();
      await expectLiveStatus(screen, platform, 'Tab: Settings');

      // 5. Listbox option aria-selected transitions across all five targets.
      const optionRole = ariaRole(platform, 'option', 'button', 'text');
      const apple = screen.getByRole(optionRole, 'Apple');
      const pear = screen.getByRole(optionRole, 'Pear');
      await expect(apple).toBeSelected();
      await expect(pear).not.toBeSelected();
      await pear.tap();
      await expect(pear).toBeSelected();
      await expect(apple).not.toBeSelected();
      await expectLiveStatus(screen, platform, 'Fruit: Pear');

      // 6. Calendar gridcell aria-selected transitions on targets exposing gridcell roles.
      if (platform === 'web' || platform === 'windows') {
        const nov1 = screen.getByRole('gridcell', 'November 1');
        const nov2 = screen.getByRole('gridcell', 'November 2');
        await expect(nov1).not.toBeSelected();
        await screen.getByRole('button', 'November 1').tap();
        await expect(nov1).toBeSelected();
        await expect(nov2).not.toBeSelected();
        await expectLiveStatus(screen, platform, 'Picked: November 1');
      }
    },
  );
}
