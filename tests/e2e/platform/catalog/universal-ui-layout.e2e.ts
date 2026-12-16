import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// The About tab's 240px column (examples/ui): a one-line Text stops at the column's edge, where
// its ellipsis is drawn, and a Row with alignment="end" puts the small min on the bottom of the
// 48px 12. Web, Android and the desktop host draw these elements with ui.css. Before, the label
// ran past the column (Chromium and Android cut it at the screen's edge with no ellipsis) and the
// 12 sat on the default 20px line, as short as min, so the alignment moved nothing.
for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: a one-line Text ends at its column's edge and Row alignment moves a small Text`,
    {
      tags: scenarioTags(id),
      ...only(
        ['web', 'android', 'macos', 'windows'],
        "iOS draws Universal UI's Text and Row with SwiftUI, not ui.css, so these CSS boxes are not its layout",
      ),
    },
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
