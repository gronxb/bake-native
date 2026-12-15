import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios.ts';

// Regression guard for Universal UI (<Host> + SwiftUI/Compose/Web controls):
// catches the iOS BakeSwiftUIHostView vertical sizing regression where <Host> collapsed to 0 height,
// shifting top controls behind the status bar/navigation bar and hiding children from accessibility.

async function expectBelowAndroidHeader(screen: Screen) {
  const header = await screen.getByTestId('android:id/action_bar').boundingBox();
  if (!header) throw new Error('Missing Android action bar');
  const controls = [
    screen.getByText('Settings', { exact: true }),
    ...['Save', 'Share', 'Later'].map((label) => screen.getByRole('button', label)),
    screen.getByText('Pressed 1 times', { exact: true }),
  ];
  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box?.y).toBeGreaterThanOrEqual(header.y + header.height);
  }
}

test.describe('brownfield parity — universal UI', { tags: ['parity', 'agent'] }, () => {
  test(
    'Octane Universal UI lays out top controls below the header and counts Save presses',
    { tags: scenarioTags('universal-ui') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'universal-ui');
      await screen.getByText('Settings', { exact: true }).waitFor();

      await agent.act('tap the Save button once');

      await expect(screen.getByText('Pressed 1 times', { exact: true })).toBeVisible();
      if (platform === 'android') return expectBelowAndroidHeader(screen);
      await agent.assert(
        'The Settings heading, Save/Share/Later buttons, and "Pressed 1 times" counter are all cleanly visible below the navigation bar without overlapping the status bar or back button',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'React Universal UI lays out top controls below the header and counts Save presses',
    { tags: scenarioTags('universal-ui-react') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'universal-ui-react');
      await screen.getByText('Settings', { exact: true }).waitFor();

      await agent.act('tap the Save button once');

      await expect(screen.getByText('Pressed 1 times', { exact: true })).toBeVisible();
      if (platform === 'android') return expectBelowAndroidHeader(screen);
      await agent.assert(
        'The Settings heading, Save/Share/Later buttons, and "Pressed 1 times" counter are cleanly visible below the navigation bar without clipping or overlapping system chrome',
        { agent: 'parity', vision: true },
      );
    },
  );
});

for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: Enter in the Display name field runs onSubmitEditing`,
    { tags: [...scenarioTags(id), 'input'], platforms: ['web', 'ios', 'android'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Edit name').tap();
      const field = screen.getByRole('textbox', 'Display name');
      await field.tap();
      // agent-device types through its own keyboard, which commits each letter, so this does not
      // reach Android's composing case (keydown as `Process`); primitives.native.test.ts covers
      // the native submit event it relies on.
      await field.pressSequentially('a');
      await field.press('Enter');
      // onSubmitEditing closes the sheet.
      await expect(field).not.toBeVisible();
    },
  );
}

// The About tab's 240px column (examples/ui): a one-line Text stops at the column's edge, where
// its ellipsis is drawn, and a Row with alignment="end" puts the small min on the bottom of the
// 48px 12. Web and Android draw these elements with ui.css; iOS draws SwiftUI. Before, the label
// ran past the column (Chromium and Android cut it at the screen's edge with no ellipsis) and the
// 12 sat on the default 20px line, as short as min, so the alignment moved nothing.
for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: a one-line Text ends at its column's edge and Row alignment moves a small Text`,
    { tags: scenarioTags(id), platforms: ['web', 'android'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const about =
        platform === 'android' ? screen.getByText('About', { exact: true }) : screen.getByRole('tab', 'About');
      await about.tap();
      const column = await screen.getByTestId('eta-column').boundingBox();
      const note = await screen.getByTestId('one-line-note').boundingBox();
      const value = await screen.getByTestId('eta-value').boundingBox();
      const unit = await screen.getByTestId('eta-unit').boundingBox();
      if (!column || !note || !value || !unit) throw new Error('Missing a box on the About tab');
      const edge = column.width / 240; // one CSS px in the boxes' units
      const boxes = JSON.stringify({ column, note, value, unit });

      expect(Math.abs(note.x - column.x), 'the note starts at the column').toBeLessThanOrEqual(edge);
      expect(note.x + note.width, 'the note ends at the column edge').toBeLessThanOrEqual(
        column.x + column.width + edge,
      );
      expect(note.height, 'the note is one line').toBeLessThan(unit.height * 1.5);

      expect(value.height, `the 48px 12 has a line that fits it: ${boxes}`).toBeGreaterThan(unit.height * 2);
      expect(
        Math.abs(unit.y + unit.height - (value.y + value.height)),
        'min sits on the bottom of 12',
      ).toBeLessThanOrEqual(2 * edge);
    },
  );
}
