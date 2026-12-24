import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A click goes to what was pressed, not to what lies under the pointer at the release (UI Events, #790).
// The press on the hint closes it, and "Delete" takes its place before the release.

for (const id of ['press-target', 'press-target-react'] as const) {
  test(
    id + ' does not press a button that comes under the pointer during a press',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const state = screen.getByTestId('state');
      const button = screen.getByRole('button', 'Delete');
      const place = await button.boundingBox();
      await screen.getByRole('textbox', 'Name').tap();
      await expect(state).toHaveText('Deleted 0 hint open');
      const hint = await screen.getByText('Type a name').boundingBox();
      expect(hint.y, 'the hint is where the button was').toBeGreaterThanOrEqual(place.y - 1);
      expect(hint.y + hint.height).toBeLessThanOrEqual(place.y + place.height + 1);

      await screen.getByText('Type a name').tap();
      await expect(state, 'the press closed the hint, the release pressed nothing').toHaveText('Deleted 0 hint closed');
      await button.tap();
      await expect(state, 'a press of its own reaches the button').toHaveText('Deleted 1 hint closed');
    },
  );
}
