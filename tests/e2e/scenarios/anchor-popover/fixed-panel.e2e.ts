import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb } from '../../support/platform.ts';

// tests/anchor-popover: a menu anchored (CSS anchor positioning) to a trigger in a full-screen
// `position: fixed` panel, opened after the page under the panel has been scrolled. The menu
// opens right under its trigger, on screen. On native targets it once opened at the trigger's
// unscrolled document position: above the screen, by as much as the page was scrolled.

test(
  'a menu anchored in a fixed panel opens under its trigger over a scrolled page',
  { tags: scenarioTags('anchor-popover') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'anchor-popover');
    // "Open panel" is under forty rows. A phone and a desktop window read it as hidden there, which
    // no role query matches, so they scroll until it shows; the web scrolls the button into view.
    const open = screen.getByRole('button', 'Open panel');
    if (!isWeb(platform)) await screen.scrollUntilVisible(open, { direction: 'down' });
    else await open.scrollIntoView();
    await open.tap();

    const trigger = screen.getByRole('button', 'Actions');
    await trigger.tap();
    const copy = screen.getByRole('menuitem', 'Copy');
    await expect(copy).toBeVisible();
    const t = await trigger.boundingBox();
    const c = await copy.boundingBox();
    // Under the trigger (4px offset, then the menu's border and padding) and at its left edge.
    // The trigger's own height (38 CSS px) is the unit: Android reports boxes in device pixels.
    expect(c.y, `menu item at y ${c.y}, trigger bottom ${t.y + t.height}`).toBeGreaterThanOrEqual(t.y + t.height);
    expect(c.y - (t.y + t.height), 'the menu item is right under the trigger').toBeLessThan(t.height);
    expect(Math.abs(c.x - t.x), "the menu item is at the trigger's left edge").toBeLessThan(t.height / 3);
  },
);
