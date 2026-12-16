import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop } from '../../support/platform.ts';

// tests/popover-backdrop: with a menu (an auto popover) open, a press on a button outside it
// runs that button's click and closes the menu, as in Chromium. On native targets the press once
// only closed the menu: the popover's `::backdrop` (styled by any `::backdrop` rule, as
// Tailwind's preflight writes one) took it.

test(
  'a press outside an open menu reaches the button under it and closes the menu',
  { tags: scenarioTags('popover-backdrop') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'popover-backdrop');
    await screen.getByRole('button', 'Actions').tap();
    await expect(screen.getByRole('menuitem', 'Copy')).toBeVisible();
    // The press is one at a point, as a finger or a mouse makes it. A desktop host presses a
    // located button through accessibility as a click at its center, the same press.
    const button = screen.getByRole('button', 'Count');
    if (isDesktop(platform)) await button.tap();
    else {
      const count = (await button.boundingBox())!;
      await screen.tapAt({ x: count.x + count.width / 2, y: count.y + count.height / 2 });
    }
    await expect(screen.getByText('Pressed 1 time')).toBeVisible();
    await expect(screen.getByRole('menuitem', 'Copy')).toBeHidden();
  },
);
