import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/text-onchange/react under the system's soft keyboard, a key at a time: each key reaches the
// page as the web's events in the web's order (keydown, beforeinput, input, keyup), a handler that
// cancels one keeps the field as it was, and a value JS sets while a key is handled is not lost.
// The page writes the events of the last key as a trace: D keydown, B beforeinput, I input, U keyup.
const SOFT_KEYBOARD = only(
  ['ios'],
  "taps the keys of the system's soft keyboard one at a time (the keys of the iOS keyboard are in the accessibility tree)",
);
const tags = scenarioTags('text-onchange-react');

for (const [label, value] of [
  ['Name', 'field'],
  ['Notes', 'area'],
]) {
  test(
    `soft keyboard on ${label} reports edits before changing the field`,
    { tags, ...SOFT_KEYBOARD, timeout: 120000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'text-onchange-react');
      const field = screen.getByRole('textbox', label);
      const key = (name: RegExp) => screen.getByLabel(name).first();
      const backspace = /^delete$/i;
      const expectTrace = (text: string) => expect(screen.getByText(text, { exact: true }).first()).toBeVisible();
      const inserted = (letter: string) => {
        const upper = letter.toUpperCase();
        return `D:${letter}:Key${upper}:${upper.charCodeAt(0)} B:insertText:${letter} I:insertText:${letter} U:${letter}`;
      };
      const deletion = (events = '') => `D:Backspace:Backspace:8${events} U:Backspace`;
      const beforeDelete = ' B:deleteContentBackward:null';

      await field.tap();
      // Backspace in an empty field: a key, and no edit.
      await key(backspace).tap();
      await expectTrace(deletion());
      await field.tap();
      await key(/^a$/i).tap();
      await expect(screen.getByText(`${value}: a`)).toBeVisible();
      await screen.getByText('Block key').tap();
      await expectTrace(inserted('a'));

      // A cancelled keydown: the key is reported and the field keeps its text.
      await field.tap();
      await key(backspace).tap();
      await expectTrace(deletion());
      await expect(screen.getByText(`${value}: a`)).toBeVisible();

      // A cancelled beforeinput: the edit is reported before it would happen, and does not happen.
      await screen.getByText('Block edit').tap();
      await field.tap();
      await key(backspace).tap();
      await expectTrace(deletion(beforeDelete));
      await expect(screen.getByText(`${value}: a`)).toBeVisible();

      // JS replaces a controlled value while handling a key. It must not re-enter the keyboard's
      // gate or emit an input of its own, and the next real key must not be lost.
      await screen.getByText('Set value on key').tap();
      await field.tap();
      await key(backspace).tap();
      await expectTrace(deletion());
      await expect(screen.getByText(`${value}: x`)).toBeVisible();
      await key(/^e$/i).tap();
      await expect(screen.getByText(`${value}: xe`)).toBeVisible();
      await expectTrace(inserted('e'));

      await key(backspace).tap();
      await expectTrace(deletion(beforeDelete + ' I:deleteContentBackward:null'));
      await expect(screen.getByText(`${value}: x`)).toBeVisible();
      if (label === 'Notes') {
        await key(/^(return|enter|엔터|줄바꿈|완료)$/i).tap();
        await expectTrace('D:Enter:Enter:13 B:insertLineBreak:null I:insertLineBreak:null U:Enter');
      }
    },
  );
}

test(
  'soft keyboard uses the email layout, no automatic capitalization, and Send',
  { tags, ...SOFT_KEYBOARD, timeout: 120000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'text-onchange-react');
    const field = screen.getByRole('textbox', 'Keyboard traits');
    await field.tap();
    await expect(screen.getByLabel(/^@$/).first()).toBeVisible();
    await screen
      .getByLabel(/^(send|보내기)$/i)
      .first()
      .tap();
    await expect(screen.getByText('keys: traits:D:Enter traits:U:Enter', { exact: true }).first()).toBeVisible();
    await field.tap();
    await screen.getByLabel(/^a$/i).first().tap();
    await expect(screen.getByText('traits: a')).toBeVisible();
  },
);
