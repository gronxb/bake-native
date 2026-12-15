import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { control, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Dropdown Menu and Menubar: a radio or checkbox menu item
// reads as checked once its menu opens again. What the choices do is in
// scenarios/react-shadcn/gallery-states.e2e.ts.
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
