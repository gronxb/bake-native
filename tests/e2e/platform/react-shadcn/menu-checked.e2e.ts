import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, only } from '../../support/platform.ts';
import { control, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Dropdown Menu, Menubar and Context Menu: a radio or checkbox menu item
// reads as checked once its menu opens again. What the choices do is in
// scenarios/react-shadcn/gallery-states.e2e.ts and interactions.e2e.ts.
const READS_MENU_ITEM_CHECKED = only(
  ['ios', 'android', 'web', 'windows'],
  "reads a menu item's checked state; the macOS desktop engine reads none from an AXMenuItem",
);

test(
  'the dropdown menu reports its radio and checkbox items checked',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...READS_MENU_ITEM_CHECKED, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Dropdown Menu');
    const trigger = control(screen, platform, 'button', 'Open menu');
    await trigger.tap();
    const top = control(screen, platform, 'menuitemradio', 'Top');
    await top.tap();
    // The menu has closed before its trigger opens it again: a press while it still leaves the
    // screen dismisses it once more.
    await expect(top).toBeHidden();
    await trigger.tap();
    await expect(control(screen, platform, 'menuitemradio', 'Top')).toBeChecked();
    await expect(control(screen, platform, 'menuitemcheckbox', 'Status Bar')).toBeChecked();
  },
);

test(
  'the menubar keeps the chosen profile checked',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...READS_MENU_ITEM_CHECKED, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Menubar');
    await control(screen, platform, 'menuitem', 'Profiles').tap();
    const luis = control(screen, platform, 'menuitemradio', 'Luis');
    await luis.tap();
    await control(screen, platform, 'menuitem', 'Profiles').tap();
    await expect(luis).toBeChecked();
  },
);

test(
  'the context menu keeps the chosen person checked',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...READS_MENU_ITEM_CHECKED, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Context Menu');
    const area = screen.getByText('Long-press or right-click here');
    // A pointer opens the menu with its secondary button, a finger by holding still.
    // Radix opens on a touch held 700 ms; hold well past it, as a finger would. The index behind
    // the page can still coast below a point for seconds after the swipes that found the entry, and
    // a touch then only stops it, as on a moving list: touch the area once first.
    const open = async () => {
      if (!isMobile(platform)) return area.secondaryTap();
      await area.tap();
      await area.longPress({ duration: 1500 });
    };
    const person = control(screen, platform, 'menuitemradio', 'Colm Tuite');
    await open();
    await person.tap();
    await expect(person).toBeHidden();
    await open();
    await expect(person).toBeChecked();
  },
);
