import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/field-focus-value: a text field focused as it opens (a dialog with an autofocused input,
// as shadcn/ui's Dialog and Sheet open) takes the focus and shows the value it was given, as in
// Chromium. On iOS it once showed an empty field: the host made the field first responder before
// the buffer's text was on it, and the focus it reported back carried that empty text as the
// field's value. On Android the field never took the focus: the host moved the focus while it
// read the buffer, before it created the field's EditText, and the keyboard stayed down.
// Editing the value and reopening is scenarios/catalog/behavior.e2e.ts ("controlled field
// retains edits when reopened").

test(
  'a field focused as it opens takes the focus and shows its value',
  { tags: [...scenarioTags('field-focus-value'), 'a11y'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'field-focus-value');
    await expect(screen.getByText('Name: Pedro Duarte')).toBeVisible();
    await screen.getByRole('button', 'Edit name').tap();
    const field = screen.getByRole('textbox', 'Name');
    await expect(field).toHaveValue('Pedro Duarte');
    await expect(field, 'the field focused as it opens has the focus').toBeFocused();
    await screen.getByRole('button', 'Done').tap();
    await expect(screen.getByText('Name: Pedro Duarte')).toBeVisible();
  },
);
