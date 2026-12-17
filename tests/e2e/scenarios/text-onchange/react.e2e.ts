import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// React's onChange of a text field and a textarea (tests/text-onchange/react). On native hosts it
// once ran only when the field committed (Return or blur): the mirror lines stayed empty while
// typing. As in React DOM it runs on every edit. The web (React DOM) is the reference.

const tags = scenarioTags('text-onchange-react');

test(
  'typing into a controlled field and textarea updates their mirrors without Return',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'text-onchange-react');
    const field = screen.getByRole('textbox', 'Name');
    await expect(field).toBeVisible();
    await field.tap();
    await field.pressSequentially('abc');
    await expect(screen.getByText('field: abc')).toBeVisible();
    await expect(field).toHaveValue('abc');
    const area = screen.getByRole('textbox', 'Notes');
    await area.tap();
    await area.pressSequentially('note');
    await expect(screen.getByText('area: note')).toBeVisible();
  },
);

test.describe('change listener on a text field ref', () => {
  test('receives no change while the user is typing', { tags }, async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'text-onchange-react');
    const field = screen.getByRole('textbox', 'Name');
    await field.tap();
    await field.pressSequentially('abc');
    await expect(screen.getByText('field: abc')).toBeVisible();

    await expect(screen.getByText('Committed names: none')).toBeVisible();
  });

  test('receives the edited value on Return', { tags }, async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'text-onchange-react');
    const field = screen.getByRole('textbox', 'Name');
    await field.tap();
    await field.pressSequentially('abc');
    await field.press('Enter');

    await expect(screen.getByText('Committed names: abc')).toBeVisible();
  });

  test(
    'receives the edited value when focus leaves the field',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'text-onchange-react');
      const field = screen.getByRole('textbox', 'Name');
      await field.tap();
      await field.pressSequentially('abc');
      await screen.getByRole('textbox', 'Notes').tap();

      await expect(screen.getByText('Committed names: abc')).toBeVisible();
    },
  );
});

test.describe('controlled clamping and imperative value writes', () => {
  test(
    'controlled input snaps native text back when onChange clamps to the same upper bound',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'text-onchange-react');
      const clamped = screen.getByRole('textbox', 'Max 100');
      await expect(clamped).toBeVisible();
      await expect(clamped).toHaveValue('100');
      await clamped.tap();
      await clamped.pressSequentially('9');
      if ((platform === 'ios' || platform === 'android') && typeof device?.dismissKeyboard === 'function') {
        await device.dismissKeyboard();
      }
      await expect(screen.getByText('clamped: 100')).toBeVisible();
      await expect(clamped).toHaveValue('100');
    },
  );

  test(
    'imperative event.target.value write clamps uncontrolled input text',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'text-onchange-react');
      const field = screen.getByRole('textbox', 'Imperative max 50');
      await expect(field).toBeVisible();
      await expect(field).toHaveValue('50');
      await field.tap();
      await field.pressSequentially('9');
      if ((platform === 'ios' || platform === 'android') && typeof device?.dismissKeyboard === 'function') {
        await device.dismissKeyboard();
      }
      await expect(screen.getByText('imperative: 50')).toBeVisible();
      await expect(field).toHaveValue('50');
    },
  );
});
