import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// tests/controls: checkbox and radio inputs fire click (`onClick`) even without `onChange`,
// deliver `click` before `change` with the post-toggle `event.target.checked`, and honor
// `event.preventDefault()` on `click` by canceling the toggle and suppressing `change`.

test(
  'checkbox and radio fire onClick without onChange, preserve click-before-change order, and honor preventDefault',
  { tags: scenarioTags('native-controls') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'native-controls');
    const mobile = isMobile(platform);

    // 1. Checkbox with ONLY onClick (no onChange).
    const clickOnlyCheckbox = screen.getByRole('checkbox', 'Click only checkbox');
    await scrollPageUntilVisible(screen, mobile, clickOnlyCheckbox);
    await expect(screen.getByText('Checkbox clicks: 0')).toBeVisible();
    await clickOnlyCheckbox.tap();
    await expect(screen.getByText('Checkbox clicks: 1')).toBeVisible();
    await expect(clickOnlyCheckbox).toBeChecked();
    await clickOnlyCheckbox.tap();
    await expect(screen.getByText('Checkbox clicks: 2')).toBeVisible();
    await expect(clickOnlyCheckbox).not.toBeChecked();

    // 2. Radio with ONLY onClick (no onChange): fires on initial select and on repeat tap.
    const clickOnlyRadio = screen.getByRole('radio', 'Click only radio');
    await scrollPageUntilVisible(screen, mobile, clickOnlyRadio);
    await expect(screen.getByText('Radio clicks: 0')).toBeVisible();
    await clickOnlyRadio.tap();
    await expect(screen.getByText('Radio clicks: 1')).toBeVisible();
    await expect(clickOnlyRadio).toBeChecked();
    await clickOnlyRadio.tap();
    await expect(screen.getByText('Radio clicks: 2')).toBeVisible();
    await expect(clickOnlyRadio).toBeChecked();

    // 3. Checkbox with BOTH onClick and onChange: click fires before change with toggled checked state.
    const orderedCheckbox = screen.getByRole('checkbox', 'Ordered checkbox');
    await scrollPageUntilVisible(screen, mobile, orderedCheckbox);
    await expect(screen.getByText('Order: none')).toBeVisible();
    await orderedCheckbox.tap();
    await expect(screen.getByText('Order: click:true,change:true')).toBeVisible();
    await expect(orderedCheckbox).toBeChecked();

    // 4. preventDefault() on click cancels toggle and suppresses change.
    const preventedCheckbox = screen.getByRole('checkbox', 'Prevented checkbox');
    await scrollPageUntilVisible(screen, mobile, preventedCheckbox);
    await expect(screen.getByText('Prevented: none')).toBeVisible();
    await preventedCheckbox.tap();
    await expect(screen.getByText('Prevented: click')).toBeVisible();
    await expect(preventedCheckbox).not.toBeChecked();
  },
);
