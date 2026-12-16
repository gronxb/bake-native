import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/a11y-overlays: the roles and states of overlay widgets, and a modal dialog's focus.
// - Radios read as radios with their checked state on every target. On iOS they once read as
//   switches (the hosted SwiftUI Toggle): now one element whose value spells "radio button,
//   checked" (React Native's encoding, read back as role radio).
// - A role="dialog" + aria-modal="true" with no focus code on native: the core moves the focus to
//   its first button when it opens and back to the trigger when it closes. The web page makes the
//   same moves itself (the browser does not for an ARIA modal). "focus: …" shows where it is,
//   and "dialog focus: …" repeats it inside the dialog, where the test reads it while it is open.
// - Menu items read as menu items (iOS: "menu item" in the value).
// - A calendar grid (rows of gridcells holding the days' buttons): a day's button picks it. On
//   iOS the grid is a data table (the row and column VoiceOver reads are checked by
//   native/uikit-tests/AccessibilityTableTests.swift; XCUITest does not report them).

async function radios(screen: Screen, platform: string) {
  await expect(screen.getByRole('radio', 'Medium')).toBeChecked();
  await expect(screen.getByRole('radio', 'Small')).not.toBeChecked();
  const large = screen.getByRole('radio', 'Large');
  if (platform === 'android') {
    // The named radio contains a native RadioButton covering its bounds. A ref tap tries to avoid it.
    const box = await large.boundingBox();
    await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  } else await large.tap();
  await expect(large).toBeChecked();
  await expect(screen.getByRole('radio', 'Medium')).not.toBeChecked();
  // The ARIA radiogroup.
  await expect(screen.getByRole('radio', 'Free')).toBeChecked();
  await screen.getByRole('radio', 'Pro').tap();
  await expect(screen.getByRole('radio', 'Pro')).toBeChecked();
  await expect(screen.getByRole('radio', 'Free')).not.toBeChecked();
}

async function dialogFocus(screen: Screen) {
  await screen.getByRole('button', 'Open dialog').tap();
  // Read inside the dialog: aria-modal hides the rest of the page from the accessibility tree,
  // which agent-device shows as it is when it captures through XCTest (the unfolded iPhone Duo).
  await expect(screen.getByText('dialog focus: Cancel', { exact: true })).toBeVisible();
  await screen.getByRole('button', 'Send').tap();
  await expect(screen.getByText('focus: Open dialog', { exact: true })).toBeVisible();
  await expect(screen.getByRole('button', 'Send')).toHaveCount(0);
}

async function calendar(screen: Screen) {
  await screen.getByRole('button', 'November 2').tap();
  await expect(screen.getByText('picked: November 2')).toBeVisible();
}

async function menu(screen: Screen) {
  await screen.getByRole('button', 'Actions').tap();
  await expect(screen.getByRole('menuitem', 'Copy')).toBeVisible();
  await expect(screen.getByRole('menuitem', 'Paste')).toBeVisible();
  await screen.getByRole('menuitem', 'Copy').tap();
  await expect(screen.getByRole('menuitem', 'Copy')).toHaveCount(0);
}

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  const renderer = id === 'a11y-overlays' ? 'octane' : 'react';
  test(
    `${renderer} radio groups, modal focus restoration and menu roles`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await radios(screen, platform);
      await dialogFocus(screen);
      await menu(screen);
      await calendar(screen);
      if (platform === 'web' || platform === 'windows') {
        // Chromium's own tree, and the same roles through UI Automation on Windows: listbox options,
        // table cells, the calendar grid, the tooltip. (AX on macOS has no gridcell, and reads an
        // option as static text.)
        await expect(screen.getByRole('grid', 'November 2026')).toBeVisible();
        await expect(screen.getByRole('columnheader', 'Monday')).toBeVisible();
        await expect(screen.getByRole('gridcell', 'November 2')).toBeVisible();
        await expect(screen.getByRole('option', 'Apple')).toBeVisible();
        await expect(screen.getByRole('cell', 'Kai')).toBeVisible();
        await expect(screen.getByRole('tooltip', 'Saves the file')).toBeVisible();
      }
    },
  );
}
