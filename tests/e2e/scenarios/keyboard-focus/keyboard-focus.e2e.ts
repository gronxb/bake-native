import { expect, type Locator, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isMobile } from '../../support/platform.ts';

// Text fields, the focus and the soft keyboard (the fixture app tests/keyboard-focus). The core
// owns focus and sends one focus op for every change; a phone's host shows the keyboard while a
// text field has the core's focus and hides it otherwise, with no keyboard state of its own. As
// Chromium, with a text field focused:
//
//   a tap on a button              focus moves there, the keyboard goes down, the button acts
//   a tap on an area with no focus focus goes to the body, the keyboard goes down
//   a tap on another field         focus moves there, the keyboard stays up, typing reaches it
//   a screen change unmounting it  the keyboard goes down
//   the field hidden               the keyboard goes down (focus fixup to the body)
//
// iOS and Android read the soft keyboard (the platform's own state, never the app's). A browser
// and a desktop window have none: there the same steps are checked on the focused node.

type Run = Pick<Fixtures, 'app' | 'device' | 'platform' | 'screen'>;

const tags = scenarioTags('keyboard-focus');
const status = (deploys: number, second: string) => `Deploys ${deploys} / second ${second}`;

/** Whether `field` is being edited: the soft keyboard on a phone, the focused node elsewhere. */
async function expectEditing({ device, platform }: Run, field: Locator, editing: boolean, after: string) {
  if (isMobile(platform)) {
    await expect
      .poll(() => device!.isKeyboardShown(), {
        message: `the soft keyboard is ${editing ? 'up' : 'down'} after ${after}`,
        timeout: 6000,
      })
      .toBe(editing);
  } else if (editing) await expect(field, `the field has the focus after ${after}`).toBeFocused();
  else await expect(field, `the field has lost the focus after ${after}`).not.toBeFocused();
}

/** The fixture fresh: nothing focused, the keyboard down. */
async function open(run: Run) {
  const { app, device, platform, screen } = run;
  await openScenario({ app, device, platform }, 'keyboard-focus');
  await expect(screen.getByText(status(0, 'empty'))).toBeVisible();
  await expectEditing(run, screen.getByTestId('first'), false, 'the screen opened');
}

/** The field `id` focused by a tap. */
async function focus(run: Run, id: 'first' | 'second' = 'first') {
  const field = run.screen.getByTestId(id);
  await field.tap();
  await expectEditing(run, field, true, `a tap on the ${id} field`);
  return field;
}

test(
  'a tap on a button takes the focus from a text field and the button acts',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const run = { app, device, platform, screen };
    await open(run);
    const field = await focus(run);
    await screen.getByRole('button', 'Deploys').tap();
    await expectEditing(run, field, false, 'a tap on a button');
    await expect(screen.getByText(status(1, 'empty')), 'the button acted').toBeVisible();
  },
);

test(
  'a tap on an area that takes no focus takes it from a text field',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const run = { app, device, platform, screen };
    await open(run);
    // A point near the top of the 300px area, read before the keyboard is up: the area's centre can
    // be under the keyboard, where a tap types a key.
    // A desktop host has no on-screen keyboard and presses a located node through accessibility
    // as a click at its centre.
    const text = screen.getByText('Nothing to focus here');
    const area = await text.boundingBox();
    const field = await focus(run);
    if (isDesktop(platform)) await text.tap();
    else await screen.tapAt({ x: area.x + area.width / 2, y: area.y + area.height / 10 });
    await expectEditing(run, field, false, 'a tap on an area that takes no focus');
    await expect(screen.getByText(status(0, 'empty')), 'the tap did nothing else').toBeVisible();
  },
);

test(
  'a tap on another text field moves the focus there and typing reaches it',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const run = { app, device, platform, screen };
    await open(run);
    const first = await focus(run);
    const second = screen.getByTestId('second');
    await second.tap();
    // The keyboard stays up from one field to the other.
    await expectEditing(run, second, true, 'a tap on the second field');
    if (!isMobile(platform)) await expect(first, 'the first field gave the focus away').not.toBeFocused();
    await second.pressSequentially('abc');
    await expect(screen.getByText(status(0, 'abc')), 'typing reached the second field').toBeVisible();
  },
);

test(
  'a screen change that unmounts the focused text field ends its editing',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const run = { app, device, platform, screen };
    await open(run);
    const field = await focus(run);
    await field.press('Enter');
    await expect(screen.getByText('Next screen'), 'Enter changed the screen').toBeVisible();
    await expect(field).toHaveCount(0);
    if (isMobile(platform)) await expectEditing(run, field, false, 'the focused field unmounted');
  },
);

test(
  'hiding the focused text field ends its editing',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const run = { app, device, platform, screen };
    await open(run);
    const field = await focus(run, 'second');
    await field.press('Enter');
    await expect(screen.getByText(status(0, 'hidden')), 'Enter hid the second field').toBeVisible();
    await expect(field).toBeHidden();
    if (isMobile(platform)) await expectEditing(run, field, false, 'the focused field hidden');
  },
);
