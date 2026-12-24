import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { box, settle } from '../../support/norrow/browse.ts';
import { ariaRole, isMobile } from '../../support/platform.ts';

// Norrow's Browse screen (examples/norrow): a tap on the search field gives it the keyboard; a tap
// on the page's background then takes it away and leaves the page where it was, as in Chromium (a
// tap outside a focused field blurs it, nothing scrolls). The page must not jump to its end when
// the field lets go.
//
// "Has the keyboard" is each host's own: on a phone the soft keyboard is up, then down; where the
// keyboard is hardware (a browser, a desktop window) the field is focused, then not.
//
// The page's position is the search field's and the product count's: both are where they were
// before the field was tapped.
test(
  'a tap on the background after the search field takes the keyboard away and keeps the scroll',
  { tags: scenarioTags('norrow'), timeout: 600000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    const mobile = isMobile(platform);
    await openScenario({ app, device, platform }, 'norrow');
    await settle();
    await screen
      .getByRole(ariaRole(platform, 'tab', 'button'), 'Browse')
      .first()
      .tap();
    await settle();
    const field = () => screen.getByLabel('Search products');
    const count = () => screen.getByText('Sorted by popularity');
    const fieldBefore = await box(field);
    const countBefore = await box(count);

    await field().first().tap();
    await settle();
    if (mobile) {
      expect(await device!.isKeyboardShown(), 'the keyboard is up').toBe(true);
      await expectKeyboardWindow(device!, 'Search products tapped');
    } else await expect(field().first(), 'the search field has the focus').toBeFocused();

    // The background: the product count's line (no listener), away from the field. A finger lands
    // beside the text; a pointer clicks the line itself, which every pointer engine can address.
    if (mobile) {
      await screen.tapAt({ x: countBefore.x + countBefore.width + 4, y: countBefore.y + countBefore.height / 2 });
    } else {
      await count().first().tap();
    }
    await settle();
    if (mobile) expect(await device!.isKeyboardShown(), 'the keyboard is down').toBe(false);
    else await expect(field().first(), 'the search field gave the focus up').not.toBeFocused();

    // Still on screen: a page that jumped to its end took the field and the count with it.
    await expect(field(), 'the search field is still on screen (the page did not jump)').toBeVisible({ timeout: 3000 });
    await expect(count(), 'the product count is still on screen').toBeVisible({ timeout: 3000 });
    const fieldAfter = await box(field);
    const countAfter = await box(count);
    expect(
      Math.abs(fieldAfter.y - fieldBefore.y),
      `the search field stays (${fieldBefore.y}, then ${fieldAfter.y})`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(countAfter.y - countBefore.y),
      `the page did not scroll (${countBefore.y}, then ${countAfter.y})`,
    ).toBeLessThanOrEqual(2);
  },
);
