import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Octane's onInput and onChange of a text field and a textarea (tests/text-onchange/octane): the
// DOM's events, unchanged by React's mapping. onInput runs on every edit; onChange (the DOM's
// change) when the field commits: focus leaves it after an edit, or Return in a single-line
// field. The web (Chromium) is the reference.

test(
  'an edited field fires change when it loses focus or on Return, not per keystroke',
  { tags: scenarioTags('text-onchange') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'text-onchange');
    await expect(screen.getByText('commits: field 0, area 0, last ')).toBeVisible();
    const field = screen.getByRole('textbox', 'Name');
    await field.tap();
    await field.pressSequentially('abc');
    await expect(screen.getByText('field: abc')).toBeVisible();
    await expect(screen.getByText('commits: field 0, area 0, last ')).toBeVisible();
    // Focus moves to the textarea: the field commits.
    const area = screen.getByRole('textbox', 'Notes');
    await area.tap();
    await expect(screen.getByText('commits: field 1, area 0, last abc')).toBeVisible();
    await area.pressSequentially('note');
    await expect(screen.getByText('area: note')).toBeVisible();
    // Focus moves to the button: the textarea commits.
    await screen.getByRole('button', 'Done').tap();
    await expect(screen.getByText('commits: field 1, area 1, last note')).toBeVisible();
    // Return commits the field again after another edit.
    await field.tap();
    await field.pressSequentially('d');
    await field.press('Enter');
    await expect(screen.getByText('commits: field 2, area 1, last abcd')).toBeVisible();
  },
);
