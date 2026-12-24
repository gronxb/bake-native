import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// The row of the focused field gets another parent while the user types (#550). React and Octane mount
// such a row again, so its field is new and empty. The app must stay usable: an endless exchange of
// focus and blur once blocked it on Android.

for (const id of ['keyed-move', 'keyed-move-react'] as const) {
  test(
    id + ' mounts a row again under another parent and takes input afterwards',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Note A');
      await field.tap();
      await field.pressSequentially('ay');
      await expect(field).toHaveValue('');
      const tops = async () => {
        const boxes = await Promise.all(['B', 'C', 'A'].map((row) => screen.getByTestId('row-' + row).boundingBox()));
        return boxes.every((box, i) => i === 0 || box.y > boxes[i - 1].y);
      };
      await expect.poll(tops).toBe(true);

      const other = screen.getByRole('textbox', 'Note B');
      await other.tap();
      await other.pressSequentially('hi');
      await expect(other).toHaveValue('hi');
      await field.tap();
      await field.pressSequentially('ok');
      await expect(field).toHaveValue('ok');
    },
  );
}
