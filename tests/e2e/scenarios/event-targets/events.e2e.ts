import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isMobile, option } from '../../support/platform.ts';

// event.currentTarget on every host: the React app tests/event-current-target/react checks each
// event in its handler and shows "<name> ok" when currentTarget was the element whose handler ran
// (the target itself, or the ancestor a focus or key event reached) and null once dispatch was
// over. Each test acts as a user would and reads the check from the screen. The web is React DOM
// in Chromium, the reference. tests/event-current-target/event-current-target.test.ts checks the
// same app headless. The checkbox's change is scenarios/catalog/behavior.e2e.ts ("React checkbox
// change carries the checked target"); a native field's submit is platform/event-targets.

const tags = scenarioTags('event-targets-react');

/** Opens the app with its checks at "-". */
async function open({ app, device, platform, screen }: Fixtures) {
  await openScenario({ app, device, platform }, 'event-targets-react');
  await expect(screen.getByText(/^input -$/)).toBeVisible();
}

/** The check line `<name> ok`. Read by its text: on Android the text is a child of the
 *  testId's node, so the node's own text is empty. */
const ok = (screen: Screen, name: string) => screen.getByText(new RegExp(`^${name} ok$`));

test(
  'input: the field is currentTarget while its onInput runs',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await screen.getByTestId('field').fill('abc');
    await expect(ok(screen, 'input')).toBeVisible();
  },
);

test(
  'change: the select is currentTarget while its onChange runs',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    // A finger opens the platform's menu and taps the option. A pointer has no stable way into the
    // browser's or the desktop host's own menu, so there the option is picked on the control.
    if (isMobile(platform)) {
      await screen.getByTestId('select').tap();
      await screen.getByText('Banana').tap();
    } else await screen.getByTestId('select').selectOption(option(platform, 'Banana', 'b'));
    await expect(ok(screen, 'select')).toBeVisible();
  },
);

test(
  'scroll: the scrolled list is currentTarget while its onScroll runs',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    // The desktop engines have no scroll to an edge: they scroll the list a page with its
    // accessibility scroll action, as the wheel does.
    if (isDesktop(platform)) await screen.getByTestId('list').swipe({ direction: 'down' });
    else await screen.getByTestId('list').scrollTo('bottom');
    await expect(ok(screen, 'scroll')).toBeVisible();
  },
);

test(
  'focus: the field sees itself as currentTarget, the form sees itself with the field as target',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await screen.getByTestId('field').tap();
    await expect(ok(screen, 'focus')).toBeVisible();
    await expect(ok(screen, 'focus-parent')).toBeVisible();
  },
);

test(
  'keydown: the field sees itself as currentTarget, the form sees itself with the field as target',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    // Enter: an on-screen keyboard's letters send no key events on iOS and Android, Return does.
    await screen.getByTestId('field').press('Enter');
    await expect(ok(screen, 'key')).toBeVisible();
    // Android's soft keyboard stays up after the key, over the checks below the fields (the
    // Samsung keyboard on a phone), so the next check would read a line it covers.
    if (platform === 'android') await device!.dismissKeyboard();
    await expect(ok(screen, 'key-parent')).toBeVisible();
  },
);

test(
  'pointer-only child: tapping it fires its pointerdown and pointerup as well as its parent onClick',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await screen.getByTestId('pointer-child').tap();
    await expect(ok(screen, 'pointer-down')).toBeVisible();
    await expect(ok(screen, 'pointer-up')).toBeVisible();
    await expect(ok(screen, 'pointer-click-parent')).toBeVisible();
  },
);
