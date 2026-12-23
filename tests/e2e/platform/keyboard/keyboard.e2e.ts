import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags, type ScenarioId } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { only } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// examples/keyboard (Octane) and examples/keyboard/react: the keyboard
// APIs of @bake-native/core, /react and /octane on one profile form.
//  - Every target: FocusedInput follows the focused field (also for fields with no focus handler of
//    their own), KeyboardController.setFocusTo walks fields in document order, and
//    useFocusedInputHandler reports each edit.
//  - Web, macOS & Windows: a hardware keyboard types into the focused field; no soft keyboard
//    shows, so the KeyboardToolbar that rides on one never appears.
//  - iOS & Android: the soft keyboard shows; KeyboardAwareScrollView keeps the focused field above
//    the KeyboardToolbar that rides on the keyboard, also as the toolbar moves focus;
//    useKeyboardHandler sees start, animation frames and end; Done hides keyboard and toolbar.

const RENDERERS: Array<[string, ScenarioId]> = [
  ['octane', 'keyboard'],
  ['react', 'keyboard-react'],
];

const focused = (screen: Fixtures['screen'], id: string) => screen.getByText(`Focused: ${id}`);

/** The focused field's box clears the toolbar's top once KeyboardAwareScrollView's smooth scroll settles. */
async function expectAboveToolbar(screen: Fixtures['screen'], label: string) {
  let last: { field: { y: number; height: number } | null; bar: { y: number; height: number } | null } = {
    field: null,
    bar: null,
  };
  await expect
    .poll(async () => {
      const [field, bar] = await Promise.all([
        screen.getByRole('textbox', label).boundingBox(),
        screen.getByRole('button', 'Done').boundingBox(),
      ]);
      last = { field, bar };
      if (!field || !bar) return false;
      // The toolbar's buttons sit inside the 44 px bar: its top is at most one button height above them.
      const barTop = bar.y - bar.height * 0.25;
      return field.y > 0 && field.y + field.height <= barTop;
    })
    .toBe(true);
  const { field, bar } = last;
  expect(field, `${label} box`).toBeTruthy();
  expect(bar, 'toolbar Done box').toBeTruthy();
  const barTop = bar!.y - bar!.height * 0.25;
  expect(field!.y + field!.height, `${label} bottom above the keyboard toolbar`).toBeLessThanOrEqual(barTop);
  expect(field!.y, `${label} top on screen`).toBeGreaterThan(0);
}

for (const [renderer, id] of RENDERERS) {
  test(
    `${renderer}: focus order, focused field and typed text (hardware keyboard)`,
    {
      tags: scenarioTags(id),
      ...only(
        ['web', 'macos', 'windows'],
        'a hardware keyboard and no soft keyboard: checks the focus order and that the keyboard toolbar never shows',
      ),
    },
    async ({ app, platform, screen }: Fixtures) => {
      await openScenario({ app, platform }, id);
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
      await expect(focused(screen, 'none')).toBeVisible();

      await screen.getByRole('textbox', 'City').tap();
      await expect(focused(screen, 'city')).toBeVisible();
      await screen.getByRole('textbox', 'City').pressSequentially('Seoul');
      await expect(screen.getByText('Typed: Seoul')).toBeVisible();

      // A page button may take the focus; setFocusTo moves on from the last focused field.
      await screen.getByRole('button', 'Next').tap();
      await expect(focused(screen, 'zip')).toBeVisible();
      await screen.getByRole('button', 'Next').tap();
      await expect(focused(screen, 'notes')).toBeVisible();
      await screen.getByRole('button', 'Prev').tap();
      await screen.getByRole('button', 'Prev').tap();
      await expect(focused(screen, 'city')).toBeVisible();
      await expect(screen.getByRole('textbox', 'City')).toHaveValue('Seoul');

      // No soft keyboard on a browser or a desktop window: the toolbar stays away.
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
      await expect(screen.getByRole('toolbar', 'Keyboard toolbar')).toHaveCount(0);
    },
  );

  test(
    `${renderer}: keyboard-aware scroll, toolbar navigation and phases (mobile)`,
    {
      tags: scenarioTags(id),
      ...only(['ios', 'android'], 'shows the soft keyboard and its KeyboardToolbar and reads the keyboard phases'),
      timeout: 120000,
    },
    async ({ device, platform, screen }: Fixtures) => {
      await openScenario({ device, platform }, id);
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
      await expect(screen.getByText('Phases: 0 start, 0 end, no frames')).toBeVisible();
      // Each field is a <label class="field"> (flex column) around its label and input: the input
      // stretches across the form, under its label, as in Chromium; not centered or beside it.
      const [form, name, nameLabel] = await Promise.all([
        screen.getByTestId('form-scroll').boundingBox(),
        screen.getByRole('textbox', 'Name').boundingBox(),
        screen.getByText('Name', { exact: true }).first().boundingBox(),
      ]);
      expect(name!.width, 'Name input spans the form').toBeGreaterThan(form!.width * 0.85);
      expect(name!.y, 'Name input below its label').toBeGreaterThanOrEqual(nameLabel!.y + nameLabel!.height);

      // Postal code sits low on the screen: the keyboard would cover it. On a short phone the Message
      // field above the form pushes it just below the bottom edge, so it is brought on first.
      const postal = screen.getByRole('textbox', 'Postal code');
      await scrollPageUntilVisible(screen, true, postal);
      // Let scroll deceleration and bounce settle before capturing the pre-keyboard scroll position.
      await atRest(postal);
      // The scroll position the keyboard must give back once it is dismissed: Postal code is on
      // screen now (Name may have scrolled above the fold on a short phone) and must return here.
      const postalTop = async () => (await postal.boundingBox())?.y;
      const originalTop = (await postalTop())!;
      await postal.tap();
      await expectKeyboardWindow(device!, 'Postal code tapped');
      await expect(screen.getByText(/^Keyboard: shown \d+ · hides 0$/)).toBeVisible();
      await expect(focused(screen, 'zip')).toBeVisible();
      await expect(screen.getByRole('button', 'Done')).toBeVisible();
      await expect(screen.getByText('Phases: 1 start, 1 end, animated')).toBeVisible();
      await expectAboveToolbar(screen, 'Postal code');

      if (platform === 'android') {
        // Keep the software keyboard active. Android's sequential typing switches to a test IME.
        await postal.fill('0');
        await expect(screen.getByText('Typed: 0')).toBeVisible();
        await postal.fill('04524');
      } else {
        // Tap the iOS soft numeric keypad directly: XCTest's synthesized text entry attaches a
        // virtual Recap HID keyboard on iOS 27+, which auto-minimizes the soft keyboard mid-test.
        for (const digit of '04524') {
          await screen
            .getByLabel(new RegExp(`^${digit}$`))
            .first()
            .tap();
        }
      }
      await expect(screen.getByText('Typed: 04524')).toBeVisible();

      // Next field: Notes, the last field, scrolls above the toolbar too; it has no next field.
      await screen.getByRole('button', 'Next field').tap();
      await expect(focused(screen, 'notes')).toBeVisible();
      await expectAboveToolbar(screen, 'Notes');
      await expect(screen.getByRole('button', 'Next field')).toBeDisabled();

      // Previous field twice: Postal code, then City; the keyboard stays up throughout.
      await screen.getByRole('button', 'Previous field').tap();
      await expect(focused(screen, 'zip')).toBeVisible();
      await screen.getByRole('button', 'Previous field').tap();
      await expect(focused(screen, 'city')).toBeVisible();
      await expectAboveToolbar(screen, 'City');
      // Switching between the numeric and the text keyboard resizes it (more start/end pairs on
      // Android), but it never hides: every start has its end and the keyboard still shows.
      await expect(screen.getByText(/^Phases: (\d+) start, \1 end, animated$/)).toBeVisible();
      await expect(screen.getByText(/^Keyboard: shown \d+ · hides 0$/)).toBeVisible();
      const settled = Number((await screen.getByTestId('kb-phases').textContent()).match(/\d+/)![0]);

      // Done hides the keyboard, the toolbar and blurs the field.
      await screen.getByRole('button', 'Done').tap();
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
      await expect(focused(screen, 'none')).toBeVisible();
      await expect(screen.getByRole('button', 'Done')).toHaveCount(0);
      await expect(screen.getByText(`Phases: ${settled + 1} start, ${settled + 1} end, animated`)).toBeVisible();

      // Reopening after a full dismissal must start at the original scroll position.
      await expect.poll(postalTop).toBeCloseTo(originalTop, 0);
      await postal.tap();
      await expectKeyboardWindow(device!, 'Postal code tapped');
      await expect(screen.getByText(/^Keyboard: shown \d+ · hides 1$/)).toBeVisible();
      await expect(focused(screen, 'zip')).toBeVisible();
      await expect(screen.getByRole('button', 'Done')).toBeVisible();
      await expect(screen.getByText(/^Phases: (\d+) start, \1 end, animated$/)).toBeVisible();
      await expectAboveToolbar(screen, 'Postal code');
      await screen.getByRole('button', 'Done').tap();
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
      await expect.poll(postalTop).toBeCloseTo(originalTop, 0);
    },
  );
}

const settle = () => new Promise((done) => setTimeout(done, 1000));

// The page's own buttons and a renderer TextInput, as in the api-keyboard-controller and
// api-text-input examples. Android ended editing on a tap outside the field even when the page had
// prevented the press's pointerdown default, so a Next with no field after the focused one blurred
// it and closed the keyboard; and its send key left a single-line field focused with the keyboard
// up. The keyboard closes and stays with the field's focus (BakeTextInput, BakeNativeRootView), so
// the checks follow the focused field (FocusedInput).
for (const [renderer, id] of RENDERERS) {
  test(
    `${renderer}: setFocusTo with no next field keeps the focus; the send key submits and blurs (mobile)`,
    {
      tags: scenarioTags(id),
      ...only(
        ['ios', 'android'],
        'a soft keyboard: the send key ends editing and hides it, where a hardware keyboard keeps the field focused',
      ),
      timeout: 120000,
    },
    async ({ device, platform, screen }: Fixtures) => {
      await openScenario({ device, platform }, id);
      await expect(focused(screen, 'none')).toBeVisible();

      // Next walks Postal code to Notes, the last field; a second Next finds no field after it
      // (setFocusTo returns false) and leaves the focus in Notes.
      const postal = screen.getByRole('textbox', 'Postal code');
      await scrollPageUntilVisible(screen, true, postal);
      // Let scroll deceleration and bounce settle before capturing the pre-keyboard scroll position.
      await atRest(postal);
      await postal.tap();
      await expectKeyboardWindow(device!, 'Postal code tapped');
      await expect(focused(screen, 'zip')).toBeVisible();
      await screen.getByTestId('focus-next').tap();
      await expect(focused(screen, 'notes')).toBeVisible();
      await screen.getByTestId('focus-next').tap();
      await settle();
      await expect(focused(screen, 'notes')).toBeVisible();
      // A tap outside the field already ends editing: unlike Next, this button does not prevent it. So this does
      // not show what its own KeyboardController.dismiss() does; the toolbar's Done above does.
      await screen.getByTestId('dismiss').tap();
      await expect(focused(screen, 'none')).toBeVisible();
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();

      // The renderer TextInput's send key runs onSubmitEditing and ends editing, as on iOS.
      const message = screen.getByRole('textbox', 'Message');
      await message.tap();
      await expectKeyboardWindow(device!, 'Message tapped');
      await expect(focused(screen, 'other')).toBeVisible();
      if (platform === 'android') await message.fill('Ada');
      else await message.pressSequentially('Ada');
      await message.press('Enter');
      await expect(screen.getByText('Sent: Ada')).toBeVisible();
      await expect(focused(screen, 'none')).toBeVisible();
      await expect(screen.getByText('Keyboard: hidden')).toBeVisible();
    },
  );
}
