import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// One handler moves the focus twice (#638). The host reports the first move while the second one waits,
// and an answer to that report once moved the focus back and forth without end, so the app hung.
// Only taps: a hardware key and `adb shell input` end Android's touch mode, and with it the hang.
// The exact order of the events is a test of the core. macOS and Windows report only the last field.

const id = 'focus-loop';
const tags = [...scenarioTags(id), 'a11y'];

test(
  'answers after focus() on two fields, and the second one has it',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    await screen.getByRole('button', 'A then B').tap();
    await expect(screen.getByTestId('state')).toHaveText(/answers yes heard.* \+b$/);
    await expect(screen.getByRole('textbox', 'Field B')).toBeFocused();
  },
);

test(
  'answers after focus() and blur(), and no field has the focus',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    await screen.getByRole('button', 'A then blur').tap();
    await expect(screen.getByTestId('state')).toHaveText(/answers yes/);
    await expect(screen.getByRole('textbox', 'Field A')).not.toBeFocused();
    await expect(screen.getByRole('textbox', 'Field B')).not.toBeFocused();
  },
);

test(
  'answers after a new field with autoFocus takes the place of the focused one',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    await screen.getByRole('button', 'Focus A').tap();
    await expect(screen.getByRole('textbox', 'Field A')).toBeFocused();
    await screen.getByRole('button', 'New field').tap();
    await expect(screen.getByTestId('state')).toHaveText(/answers yes heard.* \+c$/);
    await expect(screen.getByRole('textbox', 'Field C')).toBeFocused();
  },
);
