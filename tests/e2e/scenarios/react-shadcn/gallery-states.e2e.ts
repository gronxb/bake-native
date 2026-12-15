import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { control, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the component gallery: what a demo keeps after its menu has closed, and
// what closes a menu besides its own items. The demos' first responses are in interactions.e2e.ts.

// That a menu's radio and checkbox items read as checked is in
// platform/react-shadcn/menu-checked.e2e.ts: the macOS desktop engine reads no checked state from
// a menu item.

test(
  'the dropdown menu keeps its radio and checkbox choices and reports them',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Dropdown Menu');
    const trigger = control(screen, platform, 'button', 'Open menu');
    const billing = control(screen, platform, 'menuitem', 'Billing ⌘B');
    await trigger.tap();
    await billing.tap();
    await expect(billing).toBeHidden();
    await trigger.tap();
    const top = control(screen, platform, 'menuitemradio', 'Top');
    await top.tap();
    // The menu has closed before its trigger opens it again: a press while it still leaves the
    // screen dismisses it once more.
    await expect(top).toBeHidden();
    await trigger.tap();
    const statusBar = control(screen, platform, 'menuitemcheckbox', 'Status Bar');
    await statusBar.tap();
    await expect(screen.getByText('Last: Billing · Status bar off · top')).toBeVisible();
  },
);

test(
  'the menubar opens one menu at a time',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Menubar');
    // Radix's menubar triggers are menu items of the menubar.
    await control(screen, platform, 'menuitem', 'File').tap();
    await expect(control(screen, platform, 'menuitem', 'New Tab ⌘T')).toBeVisible();
    // A press on another trigger while a menu is open opens that menu (named by its trigger).
    await control(screen, platform, 'menuitem', 'Profiles').tap();
    if (!isMobile(platform)) await expect(screen.getByRole('menu', 'Profiles')).toBeVisible();
    await expect(control(screen, platform, 'menuitemradio', 'Luis')).toBeVisible();
  },
);

test(
  'the navigation menu closes on a press outside it',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Navigation Menu');
    await screen.getByRole('button', 'Getting started').tap();
    const link = screen.getByRole('button', /^Installation/);
    await expect(link).toBeVisible();
    // The page's heading: text outside the menu, with nothing to press. iOS reads it as text, and
    // Android as a heading with no level (its accessibility has none).
    const heading =
      platform === 'ios'
        ? screen.getByRole('text', 'Navigation Menu')
        : platform === 'android'
          ? screen.getByRole('heading', 'Navigation Menu')
          : screen.getByRole('heading', { name: 'Navigation Menu', level: 2 });
    await heading.tap();
    await expect(link).toBeHidden();
  },
);

test(
  'the calendar moves to the next month',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Calendar');
    await expect(screen.getByText('December 2026').first()).toBeVisible();
    await screen.getByRole('button', 'Go to the Next Month').tap();
    // The month's live status repeats the caption.
    await expect(screen.getByText('January 2027').first()).toBeVisible();
    await expect(screen.getByText('December 2026')).toHaveCount(0);
  },
);
