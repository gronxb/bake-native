import { expect, type Locator, type Role, test } from 'e2e';
import { expectRaisedOverlay, overlayPosition } from '../../support/keyboard/overlay.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isMobile, isWeb, option } from '../../support/platform.ts';

const IOS_BUTTON_ROLES = new Set(['button', 'switch', 'tab', 'option']);
const ANDROID_BUTTON_ROLES = new Set(['button', 'tab', 'option']);
// AX on macOS has one menu item role, and reads an option as static text (the macOS engine reads no
// AX role as an option); iOS and Android name an option a button.
const NATIVE_ROLES: Partial<Record<Role, Role>> = {
  menuitemcheckbox: 'menuitem',
  menuitemradio: 'menuitem',
  option: 'text' as Role,
};

// The web and the desktop host report a control's ARIA role (the DOM, UI Automation, AX). iOS and
// Android report the trait of the native view that draws it. AX on macOS has one menu item role,
// as iOS and Android do.
function control(screen: Fixtures['screen'], platform: string, role: Role, name?: string | RegExp) {
  if (platform === 'web' || platform === 'windows') {
    return name === undefined ? screen.getByRole(role) : screen.getByRole(role, name);
  }
  const buttonRoles = platform === 'ios' ? IOS_BUTTON_ROLES : platform === 'android' ? ANDROID_BUTTON_ROLES : undefined;
  const mapped = buttonRoles?.has(role) ? 'button' : (NATIVE_ROLES[role] ?? role);
  return name === undefined ? screen.getByRole(mapped) : screen.getByRole(mapped, name);
}

// An SVG can be the hit target inside a button or link. Tap the visible control's
// center like a finger, even when the native element at that point is the icon.
// The desktop presses the control itself: the macOS engine taps a point only with physical input.
async function tapCenter(
  screen: Fixtures['screen'],
  platform: string,
  locator: ReturnType<Fixtures['screen']['getByRole']>,
) {
  await expect(locator).toBeVisible();
  if (isDesktop(platform)) return locator.tap();
  const { x, y, width, height } = (await locator.boundingBox())!;
  await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
}

// Compare with the trigger before opening. Modal layers may hide it from accessibility.
async function expectAnchored(
  trigger: Locator,
  content: Locator,
  side: 'above' | 'below',
  open: () => Promise<void> = () => trigger.tap(),
) {
  const anchor = (await trigger.boundingBox())!;
  await open();
  await expect(content).toBeVisible();
  const box = (await content.boundingBox())!;
  const gap = side === 'above' ? anchor.y - box.y - box.height : box.y - anchor.y - anchor.height;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(anchor.height);
  expect(box.x).toBeLessThan(anchor.x + anchor.width);
  expect(box.x + box.width).toBeGreaterThan(anchor.x);
}

// Only the web lists every entry at once. A device and the desktop window show what is on screen, so
// the index scrolls until the entry is: from its top, since coming back to it can keep the scroll
// of the page before.
async function openComponent(screen: Fixtures['screen'], platform: string, title: string) {
  const native = !isWeb(platform);
  const entry = native ? screen.getByRole('button', title) : screen.getByRole('list').getByRole('button', title);
  if (native) {
    let swiped = false;
    // Android's accessibility has no heading levels; iOS reads the index's h1 as text, so there the
    // card just under it marks the top.
    const top =
      platform === 'android'
        ? screen.getByRole('heading', 'shadcn/ui')
        : platform === 'ios'
          ? screen.getByText('Choose which updates you receive.')
          : screen.getByRole('heading', { name: 'shadcn/ui', level: 1 });
    for (let i = 0; i < 24 && !(await entry.isVisible()) && !(await top.isVisible()); i++) {
      await screen.swipe({ direction: 'up' });
      swiped = true;
    }
    for (let i = 0; i < 24 && !(await entry.isVisible()); i++) {
      await screen.swipe({ direction: 'down' });
      swiped = true;
    }
    if (swiped) await new Promise((r) => setTimeout(r, 600));
  }
  await entry.tap();
  await expect(screen.getByRole('button', 'Back to components')).toBeVisible();
}

async function backToIndex(screen: Fixtures['screen'], platform: string) {
  await screen.getByRole('button', 'Back to components').tap();
  if (!isWeb(platform)) await expect(screen.getByRole('button', 'Back to components')).toBeHidden();
  else await expect(screen.getByRole('heading', { name: 'shadcn/ui', level: 1 })).toBeVisible();
}

test(
  'reopening Accordion restores its full height and switches answers',
  { tags: scenarioTags('react-shadcn'), timeout: 300000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await expect(screen.getByRole('button', 'Accordion')).toBeVisible();

    await openComponent(screen, platform, 'Accordion');
    const question = (name: string, id: string) =>
      platform === 'ios'
        ? screen.getByTestId(id)
        : // Android, like Chromium, exposes the trigger as a button inside its heading.
          screen.getByRole('button', name);
    const returns = question('What is your return policy?', 'returns-trigger');
    const support = question('How can I contact customer support?', 'support-trigger');
    const answer = screen.getByText(/Returns are accepted within 30 days/).first();
    const gap = async () => {
      const trigger = (await returns.boundingBox())!;
      const next = (await support.boundingBox())!;
      return (next.y - trigger.y) / trigger.height;
    };
    for (let i = 0; i < 2; i++) {
      await returns.tap();
      await expect(answer).toBeVisible();
      await expect.poll(gap).toBeGreaterThan(1.8);
      await returns.tap();
      await expect(answer).toBeHidden();
      await expect.poll(gap).toBeLessThan(1.2);
    }
    await support.tap();
    await expect(screen.getByText(/Reach us by email/).first()).toBeVisible();
    await returns.tap();
    await expect(answer).toBeVisible();
    await expect.poll(gap).toBeGreaterThan(1.8);
  },
);

test(
  'Alert Dialog cancel and confirm, repeated Collapsible expansion',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Alert Dialog');
    await control(screen, platform, 'button', 'Delete account').tap();
    const alertCancel = control(screen, platform, 'button', 'Cancel');
    await alertCancel.tap();
    await expect(alertCancel).toBeHidden();
    await expect(screen.getByText('Account active')).toBeVisible();
    await control(screen, platform, 'button', 'Delete account').tap();
    const alertContinue = control(screen, platform, 'button', 'Continue');
    await alertContinue.tap();
    await expect(alertContinue).toBeHidden();
    await expect(screen.getByText('Account deleted')).toBeVisible();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Collapsible');
    const toggle = control(screen, platform, 'button', 'Toggle repositories');
    // iOS reports this icon button as covered for a press by reference. Tap its measured center.
    const tapToggle = () => (platform === 'ios' ? tapCenter(screen, platform, toggle) : toggle.tap());
    for (let cycle = 0; cycle < 2; cycle++) {
      await tapToggle();
      await expect(screen.getByText(/@radix-ui\/colors/)).toBeVisible();
      await tapToggle();
      await expect(screen.getByText(/@radix-ui\/colors/)).toBeHidden();
    }
  },
);

test(
  'shadcn Dialog edits with the keyboard open and restores focus after cancel and save',
  { tags: [...scenarioTags('react-shadcn'), 'input', 'a11y'], timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    // The soft keyboard and the device fixture exist on iOS and Android only.
    const mobile = isMobile(platform);
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Dialog');
    const edit = screen.getByRole('button', 'Edit profile');
    const input = screen.getByRole('textbox', 'Name');
    const cancel = screen.getByRole('button', 'Cancel');
    const save = screen.getByRole('button', 'Save changes');
    const before = await edit.boundingBox();
    let first;
    for (const [value, action] of [
      ['Discard', cancel],
      ['Colm Tuite', save],
    ] as const) {
      await edit.tap();
      await expect(input).toHaveValue('Pedro Duarte', { timeout: 15000 });
      // Native opens without an IME. The web dialog is still scaling in at this point.
      if (mobile) await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(false);
      const atRest = mobile ? await overlayPosition(input, save) : undefined;
      await input.tap();
      if (mobile) await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(true);
      await input.fill(value);
      await expect(input).toHaveValue(value);
      await expect(save).toBeVisible();
      const typing = atRest ? await expectRaisedOverlay(device!, input, save, atRest) : await save.boundingBox();
      const position = { atRest, typing };
      if (first) expect(position).toEqual(first);
      else first = position;
      await action.tap();
      await expect(cancel).toBeHidden();
      if (mobile) await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(false);
      else await expect(edit).toBeFocused();
      await expect(screen.getByText(action === cancel ? 'Name: Pedro Duarte' : 'Name: Colm Tuite')).toBeVisible();
      expect(await edit.boundingBox()).toEqual(before);
    }
  },
);

test(
  'Drawer discards cancelled changes and dropdown actions update the page',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Drawer');
    await control(screen, platform, 'button', 'Open Drawer').tap();
    if (platform === 'ios') {
      const cancel = screen.getByRole('button', 'Cancel');
      await expect(cancel).toBeVisible();
      const { height } = await device!.viewport();
      await expect
        .poll(async () => {
          const footer = (await cancel.boundingBox())!;
          return height - footer.y - footer.height;
        })
        .toBeCloseTo(16, 0);
    }
    await control(screen, platform, 'button', 'Increase').tap();
    await expect(screen.getByText('360')).toBeVisible();
    await control(screen, platform, 'button', 'Cancel').tap();
    await expect(screen.getByText('360')).toBeHidden();
    await control(screen, platform, 'button', 'Open Drawer').tap();
    await expect(screen.getByText('350')).toBeVisible();
    await control(screen, platform, 'button', 'Decrease').tap();
    await control(screen, platform, 'button', 'Submit').tap();
    await expect(screen.getByText('Daily goal: 340')).toBeVisible();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Dropdown Menu');
    await expectAnchored(control(screen, platform, 'button', 'Open menu'), screen.getByText('My Account'), 'below');
    await control(screen, platform, 'menuitem', 'Billing ⌘B').tap();
    await expect(screen.getByText(/Last: Billing/)).toBeVisible();
    await backToIndex(screen, platform);
  },
);

test(
  'react-shadcn mobile keyboard inputs submit and dismiss',
  { tags: scenarioTags('react-shadcn') },
  async ({ app, device, platform, screen }: Fixtures) => {
    // A device and the desktop window show what is on screen: scroll to each field first.
    const native = !isWeb(platform);
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Input');
    await control(screen, platform, 'textbox', 'Email').fill('qa@bake.dev');
    await expect(screen.getByText('Typed: qa@bake.dev · —')).toBeVisible();
    await control(screen, platform, 'button', 'Subscribe').tap();
    const amount = control(screen, platform, 'textbox', 'Numeric amount');
    const phone = control(screen, platform, 'textbox', 'Phone');
    const dismiss = control(screen, platform, 'button', 'Dismiss keyboard');
    if (native) await screen.scrollUntilVisible(amount, { direction: 'down' });
    await amount.fill('4200');
    if (native) await screen.scrollUntilVisible(phone, { direction: 'down' });
    await phone.fill('010-5555-0100');
    if (native) await screen.scrollUntilVisible(dismiss, { direction: 'down' });
    await dismiss.tap();
    await control(screen, platform, 'button', 'Submit keyboard form').tap();
    await expect(screen.getByText(/Numeric: 4200 · Phone: 010-5555-0100 · Pass: 0 · Submitted: 2/)).toBeVisible();
  },
);

test(
  'react-shadcn menubar, select and sheet',
  { tags: scenarioTags('react-shadcn'), timeout: 300000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Menubar');
    await control(screen, platform, 'menuitem', 'File').tap();
    const newTab = control(screen, platform, 'menuitem', 'New Tab ⌘T');
    await newTab.tap();
    await expect(newTab).toBeHidden();
    await expect(screen.getByText('Last: New Tab')).toBeVisible();
    await control(screen, platform, 'menuitem', 'Profiles').tap();
    await control(screen, platform, 'menuitemradio', 'Luis').tap();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Select');
    const fruit =
      platform === 'ios' ? screen.getByRole('button', /Fruit|Select a fruit/) : screen.getByRole('combobox', 'Fruit');
    await expectAnchored(fruit, screen.getByText('Fruits'), 'below');
    await control(screen, platform, 'option', 'Banana').tap();
    await expect(screen.getByText('Fruits')).toBeHidden();
    await expect(screen.getByText('Picked banana')).toBeVisible();
    await (platform === 'ios' ? screen.getByRole('button', /Fruit|Banana/) : fruit).tap();
    await control(screen, platform, 'option', 'Apple').tap();
    await expect(screen.getByText('Picked apple')).toBeVisible();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Sheet');
    await control(screen, platform, 'button', /^right$/i).tap();
    await expect(screen.getByText('Make changes to your profile here.')).toBeVisible();
    await control(screen, platform, 'button', 'Save changes').tap();
    await expect(screen.getByText('Make changes to your profile here.')).toBeHidden();
  },
);

test(
  'Sonner dismissal, Switch and Tabs respond to repeat actions',
  { tags: scenarioTags('react-shadcn'), timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    const native = !isWeb(platform);
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Sonner');
    const show = control(screen, platform, 'button', 'Show Toast');
    const success = control(screen, platform, 'button', 'Success');
    const dismiss = control(screen, platform, 'button', 'Dismiss');
    const saved = screen.getByText('Profile saved');
    const created = screen.getByText('Event has been created').first();
    const width = async () => {
      const title = (await saved.boundingBox())!;
      const action = (await dismiss.boundingBox())!;
      return action.x + action.width - title.x;
    };
    await success.tap();
    await expect(saved).toBeVisible();
    const single = native ? await width() : undefined;
    await show.tap();
    await expect(created).toBeVisible();
    if (native) expect(await width()).toEqual(single);
    // Dismiss once the 4 s toast has gone: while it leaves, the stack moves the persistent toast's
    // Dismiss button, so a farm tap (2-3 s from locate to press) that lands then misses it. On the
    // Simlock farm Show Toast to the Dismiss press took 3.7-6.5 s, and two Android runs missed it.
    await expect(created).toBeHidden({ timeout: 10000 });
    await dismiss.tap();
    await expect(saved).toBeHidden();

    // Open the persistent Success toast before the 4s Show Toast so slow cloud taps do not outlast
    // auto-dismiss (both stacking orders are covered in gallery.headless.test.ts).
    await success.tap();
    await expect(saved).toBeVisible();
    await show.tap();
    await expect(created).toBeVisible();
    if (native) expect(await width()).toEqual(single);
    await expect(created).toBeHidden({ timeout: 10000 });
    await dismiss.tap();
    await expect(saved).toBeHidden();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Switch');
    await control(screen, platform, 'switch', 'Airplane Mode').tap();
    await expect(screen.getByText('Airplane mode on')).toBeVisible();
    await control(screen, platform, 'switch', 'Airplane Mode').tap();
    await expect(screen.getByText('Airplane mode off')).toBeVisible();
    await backToIndex(screen, platform);

    await openComponent(screen, platform, 'Tabs');
    await control(screen, platform, 'tab', 'Password').tap();
    await expect(screen.getByText('Change your password here.')).toBeVisible();
    await control(screen, platform, 'tab', 'Account').tap();
    await control(screen, platform, 'button', 'Save changes').tap();
    await expect(screen.getByText('Saved as Pedro Duarte')).toBeVisible();
  },
);

test(
  'first and repeat summary dialogs keep the same position and restore the card',
  {
    tags: [...scenarioTags('react-shadcn'), 'a11y'],
    timeout: 90000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    const edit = screen.getByRole('button', 'Edit summary');
    const cancel = screen.getByRole('button', 'Cancel');
    const pause = screen.getByRole('button', 'Pause summary');
    const position = async (control: typeof edit) => {
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const before = await position(edit);
    await edit.tap();
    const dialog = isMobile(platform) ? cancel : screen.getByRole('dialog');
    const first = await position(dialog);
    await expect(screen.getByText('Pause weekly summary?').first()).toBeVisible();
    await cancel.tap();
    await expect(cancel).toBeHidden();
    expect(await position(edit)).toEqual(before);
    await edit.tap();
    const second = await position(dialog);
    for (const [i, coordinate] of first.entries()) expect(Math.abs(second[i] - coordinate)).toBeLessThan(1);
    await pause.tap();
    await expect(screen.getByText('Paused').first()).toBeVisible();
    expect(await position(edit)).toEqual(before);
  },
);

test(
  'labels and checkbox indicators toggle once, including explicit htmlFor',
  {
    tags: [...scenarioTags('react-shadcn'), 'a11y'],
    timeout: 150000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    for (const page of ['Checkbox', 'Label']) {
      await openComponent(screen, platform, page);
      const box = control(screen, platform, 'checkbox', 'Accept terms and conditions');
      const caption = screen.getByTestId('terms-caption');
      await expect(screen.getByText('Terms not accepted')).toBeVisible();
      for (let cycle = 0; cycle < 2; cycle++) {
        await caption.tap();
        await expect(screen.getByText('Terms accepted')).toBeVisible();
        await box.tap();
        await expect(screen.getByText('Terms not accepted')).toBeVisible();
      }
      await backToIndex(screen, platform);
    }
  },
);

test(
  'button variants, grouped actions and local account demo respond',
  {
    tags: scenarioTags('react-shadcn'),
    timeout: 180000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    // A finger lands on the icon inside these buttons: tap their measured centre.
    const touch = isMobile(platform);
    const button = (name: string) => screen.getByRole('button', name);
    await openComponent(screen, platform, 'Button');
    let count = 0;
    for (const name of [
      'Default',
      'Secondary',
      'Outline',
      'Ghost',
      'Destructive',
      'Link',
      'Small',
      'Large',
      'Submit',
      'New',
    ]) {
      if (touch && name === 'Submit') await tapCenter(screen, platform, button(name));
      else await button(name).tap();
      await expect(screen.getByText(`Pressed ${++count} times`)).toBeVisible();
    }
    await expect(button('Disabled')).toBeDisabled();
    await backToIndex(screen, platform);
    await openComponent(screen, platform, 'Button Group');
    for (const [name, outcome] of [
      ['Archive', 'Archived'],
      ['Go Back', 'Inbox'],
      ['Snooze', 'Snoozed'],
    ]) {
      if (touch) await tapCenter(screen, platform, button(name));
      else await button(name).tap();
      await expect(screen.getByText(outcome)).toBeVisible();
    }
    await backToIndex(screen, platform);
    await openComponent(screen, platform, 'Card');
    await button('Sign Up').tap();
    await button('Create account').tap();
    await expect(screen.getByText('Enter your email and password.')).toBeVisible();
    await button('Back to login').tap();
    await button('Login with Google').tap();
    await expect(screen.getByText('Demo signed in with Google')).toBeVisible();
  },
);

type Gallery = ReturnType<typeof gallery>;

function gallery({ screen, platform }: Fixtures) {
  const button = (name: string | RegExp) => screen.getByRole('button', name);
  const visible = (text: string | RegExp) => expect(screen.getByText(text).first()).toBeVisible({ timeout: 15000 });
  const visit = async (title: string, check: () => Promise<void>) => {
    await openComponent(screen, platform, title);
    await check();
    await backToIndex(screen, platform);
  };
  return { visit, button, visible, screen, platform, mobile: isMobile(platform), web: isWeb(platform) };
}

function walkthrough(name: string, exercise: (ui: Gallery) => Promise<void>) {
  test(
    name,
    { tags: scenarioTags('react-shadcn'), timeout: 300000 },
    async ({ app, device, screen, platform }: Fixtures) => {
      const fixtures = { app, device, screen, platform };
      await openScenario(fixtures, 'react-shadcn');
      await exercise(gallery(fixtures));
    },
  );
}

walkthrough(
  'gallery alerts, aspect ratio, avatar, badges and breadcrumb',
  async ({ visit, visible, button, screen }) => {
    await visit('Alert', async () => {
      await visible('Payment successful');
      await visible('Unable to process your payment');
    });
    await visit('Aspect Ratio', () => visible('16 : 9'));
    await visit('Avatar', async () => {
      await visible('CN');
      await visible('JS');
    });
    await visit('Badge', async () => {
      await visible('Verified');
      await visible('Destructive');
    });
    await visit('Breadcrumb', async () => {
      await button('Home').tap();
      await expect(button('Components')).toBeHidden();
      await expect(screen.getByText('Home').first()).toBeVisible();
    });
  },
);

walkthrough(
  'gallery calendar dates, carousel round trip and chart labels',
  async ({ visit, button, visible, screen, platform, mobile }) => {
    await visit('Calendar', async () => {
      for (const [date, day] of [
        ['Friday, December 18th, 2026', '18'],
        ['Saturday, December 12th, 2026', '12'],
      ]) {
        await (mobile ? screen.getByLabel(new RegExp('^' + date + '$')) : button(new RegExp(date + '$'))).tap();
        await visible('Selected 2026-12-' + day);
      }
    });
    await visit('Carousel', async () => {
      const previous = button('Previous slide');
      await expect(previous).toBeDisabled();
      for (let cycle = 0; cycle < 2; cycle++) {
        await tapCenter(screen, platform, button('Next slide'));
        await expect(previous).toBeEnabled();
        await tapCenter(screen, platform, previous);
        await expect(previous).toBeDisabled();
      }
    });
    await visit('Chart', async () => {
      const jan = (await screen.getByText('Jan').first().boundingBox())!;
      const jun = (await screen.getByText('Jun').first().boundingBox())!;
      expect(jun.x).toBeGreaterThan(jan.x + jan.width);
    });
  },
);

walkthrough(
  'gallery command selection and context menu reopening',
  async ({ visit, visible, screen, platform, mobile }) => {
    await visit('Command', async () => {
      const search = screen.getByRole(platform === 'ios' ? 'textbox' : 'combobox');
      await search.fill('nothing matches');
      await visible('No results found.');
      await search.fill('bill');
      await control(screen, platform, 'option', /Billing/).tap();
      await visible('Selected Billing');
    });
    await visit('Context Menu', async () => {
      const area = screen.getByText('Long-press or right-click here');
      // A pointer opens the menu with its secondary button, a finger by holding still.
      // Radix opens on a touch held 700 ms; hold well past it, as a finger would. The index behind
      // the page can still coast below a point for seconds after the swipes that found the entry, and
      // a touch then only stops it, as on a moving list: touch the area once first.
      const open = async () => {
        if (!mobile) return area.secondaryTap();
        await area.tap();
        await area.longPress({ duration: 1500 });
      };
      const person = control(screen, platform, 'menuitemradio', 'Colm Tuite');
      await open();
      await person.tap();
      await expect(person).toBeHidden();
      // That the chosen person reads as checked is in platform/react-shadcn/menu-checked.e2e.ts.
      await open();
      await control(screen, platform, 'menuitem', /^Reload/).tap();
      await visible('Last: Reload');
    });
  },
);

walkthrough(
  'gallery empty state, field validation and hover card',
  async ({ visit, visible, button, screen, platform, web }) => {
    await visit('Empty', async () => {
      for (let cycle = 0; cycle < 2; cycle++) {
        await button('Create Project').tap();
        await visible('My first project');
        await button('Remove project').tap();
        await visible('No Projects Yet');
      }
    });
    await visit('Field', async () => {
      await button('Submit').tap();
      await visible('Username must be at least 2 characters.');
      await screen.getByRole('textbox', 'Username').fill('baker');
      if (!web) {
        // The description covers a different gallery entry on each viewport. Dismissing the
        // keyboard here must leave the Field page open without activating the list underneath.
        await expect(button('Field')).toBeHidden();
        await tapCenter(screen, platform, screen.getByText('Your public display name.'));
        await expect(screen.getByRole('textbox', 'Username')).toBeVisible();
      }
      await button('Submit').tap();
      await visible('Saved as baker');
    });
    await visit('Hover Card', async () => {
      const link = button('@nextjs');
      // Only the web engine hovers everywhere (macOS needs physical input for it): a press opens the card too.
      if (web) await link.hover();
      else await link.tap();
      await visible('Joined December 2021');
    });
  },
);

// Input OTP is in platform/react-shadcn/input-otp.e2e.ts.
walkthrough('gallery item undo and shortcut keys', async ({ visit, button, visible }) => {
  await visit('Item', async () => {
    await button('Action').tap();
    await visible('Saved Item');
    await button('Undo').tap();
    await visible('Basic Item');
  });
  await visit('Kbd', async () => {
    await visible('Ctrl');
    await visible('B');
  });
});

walkthrough(
  'gallery Native Select changes the platform picker twice',
  async ({ visit, button, visible, screen, platform, mobile }) => {
    await visit('Native Select', async () => {
      await visible('Status: todo');
      for (const [label, value] of [
        ['Done', 'done'],
        ['In Progress', 'in-progress'],
      ]) {
        if (!mobile) {
          await screen.getByRole('combobox', 'Status').selectOption(option(platform, label, value));
        } else {
          const status = platform === 'ios' ? button('Status') : screen.getByRole('combobox', 'Status');
          await tapCenter(screen, platform, status);
          if (platform === 'ios') await button(label).tap();
          else await screen.getByText(label).first().tap();
        }
        await visible('Status: ' + value);
      }
    });
  },
);

walkthrough('gallery navigation, pagination and popover', async ({ visit, button, visible, screen, platform, web }) => {
  await visit('Navigation Menu', async () => {
    const open = button('Getting started');
    for (const name of ['Installation', 'Typography']) {
      if (web) await open.hover();
      else await open.tap();
      const link = button(new RegExp('^' + name));
      await link.tap();
      await expect(link).toBeHidden();
      await visible('Reading ' + name);
    }
    await button('Docs').tap();
    await visible('Reading Docs');
  });
  await visit('Pagination', async () => {
    for (const page of ['3', '2']) {
      await tapCenter(screen, platform, screen.getByText(page, { exact: true }));
      await visible('Page ' + page + ' of 10');
    }
    await tapCenter(screen, platform, screen.getByLabel('Go to next page'));
    await visible('Page 3 of 10');
    await tapCenter(screen, platform, screen.getByLabel('Go to previous page'));
    await visible('Page 2 of 10');
  });
  await visit('Popover', async () => {
    for (const width of ['50%', '80%']) {
      await expectAnchored(button('Open popover'), screen.getByText('Dimensions'), 'below');
      await screen.getByRole('textbox', 'Width').fill(width);
      await visible('Width: ' + width);
      await button('Close popover').tap();
      await expect(screen.getByText('Dimensions')).toBeHidden();
      await visible('Width: ' + width);
    }
  });
});

walkthrough(
  'gallery progress, radio choices, panel boundaries and nested scrolling',
  async ({ visit, button, visible, screen, platform, mobile }) => {
    await visit('Progress', async () => {
      await button('+').tap();
      await visible(/^44 ?%$/);
      await button('−').tap();
      await visible(/^33 ?%$/);
    });
    await visit('Radio Group', async () => {
      for (const value of ['compact', 'default', 'compact']) {
        await control(screen, platform, 'radio', new RegExp('^' + value + '$', 'i')).tap();
        await visible('Density: ' + value);
      }
    });
    await visit('Resizable', async () => {
      const box = async (name: string) => (await screen.getByText(name).first().boundingBox())!;
      const one = await box('One'),
        two = await box('Two'),
        three = await box('Three');
      expect(two.x).toBeGreaterThan(one.x + one.width);
      expect(three.y).toBeGreaterThan(two.y + two.height);
    });
    await visit('Scroll Area', async () => {
      const first = screen.getByText('v1.2.0-beta.50').first();
      const box = (await first.boundingBox())!;
      if (mobile) {
        // UIKit removes clipped rows from the accessibility tree. Track a row
        // in the middle of the panel that stays on screen throughout the swipe.
        const middle = screen.getByText('v1.2.0-beta.46').first();
        const before = (await middle.boundingBox())!;
        const x = box.x + box.width / 2;
        await screen.swipe({ from: { x, y: box.y + box.height * 7 }, to: { x, y: box.y }, duration: 450 });
        await expect.poll(async () => (await middle.boundingBox())!.y).toBeLessThan(before.y - before.height);
      } else {
        await screen.getByText('v1.2.0-beta.30').scrollIntoView();
        expect((await first.boundingBox())!.y).toBeLessThan(box.y);
      }
    });
  },
);

walkthrough(
  'gallery separator orientation, loading states, sliders and invoice totals',
  async ({ visit, button, visible, screen, mobile }) => {
    await visit('Separator', async () => {
      const line = (await screen.getByTestId('separator-horizontal').boundingBox())!;
      expect(line.width).toBeGreaterThan(line.height);
      await visible('Radix Primitives');
    });
    await visit('Skeleton', async () => {
      const placeholder = (await screen.getByTestId('profile-skeleton').boundingBox())!;
      expect(placeholder.width).toBeGreaterThan(placeholder.height);
      expect(placeholder.height).toBeGreaterThan(0);
    });
    await visit('Slider', async () => {
      await visible('Volume 50 · Range 25–75');
      // A finger drags the thumb. A keyboard steps it, on the web and on the desktop.
      const volume = mobile ? screen.getByLabel('Volume').first() : screen.getByRole('slider').first();
      if (mobile) {
        const thumb = (await volume.boundingBox())!;
        const x = thumb.x + thumb.width / 2,
          y = thumb.y + thumb.height / 2;
        await screen.swipe({ from: { x, y }, to: { x: x + thumb.width / 4, y }, duration: 400 });
        await visible(/^Volume (?:[5-9][1-9]|[6-9]0|100) · Range 25–75$/);
      } else {
        await volume.press('ArrowRight');
        await visible('Volume 51 · Range 25–75');
      }
    });
    await visit('Spinner', async () => {
      await expect(button(/Loading/)).toBeDisabled();
      await visible('Syncing');
    });
    await visit('Table', async () => {
      await visible('INV001');
      await visible('$1,200.00');
    });
  },
);

walkthrough(
  'gallery sends text, toggles formatting and displays a tooltip',
  async ({ visit, button, visible, screen, platform, mobile, web }) => {
    await visit('Textarea', async () => {
      const input = screen.getByRole('textbox', 'Your message');
      for (const message of ['Hello', 'Again']) {
        await input.fill(message);
        await visible('5 characters');
        await button('Send message').tap();
        await visible('Message sent');
        await expect(button('Send message')).toBeDisabled();
      }
    });
    await visit('Toggle', async () => {
      for (const state of ['on', 'off', 'on', 'off']) {
        await tapCenter(screen, platform, button('Toggle bold'));
        await visible('Bold ' + state);
      }
    });
    await visit('Toggle Group', async () => {
      await tapCenter(screen, platform, control(screen, platform, 'radio', 'Align right'));
      await tapCenter(screen, platform, button('Toggle italic'));
      await visible('Align right · bold, italic');
      await tapCenter(screen, platform, button('Toggle italic'));
      await visible('Align right · bold');
    });
    await visit('Tooltip', async () => {
      const trigger = button('Hover or focus');
      const tip = screen.getByText('Add to library').first();
      // A press shows it on touch and keyboard focus on the desktop (the macOS engine hovers only with
      // physical input). The web hovers.
      if (mobile) await expectAnchored(trigger, tip, 'above');
      else if (web) {
        await trigger.hover();
        await visible('Add to library');
      } else await expectAnchored(trigger, tip, 'above', () => trigger.focus());
    });
  },
);
