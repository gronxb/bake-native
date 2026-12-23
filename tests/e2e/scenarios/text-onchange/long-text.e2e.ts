import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';

// Text that is longer than its field: the end that was just typed is in view, and a tap means the text under it.
// macOS and Windows once always drew such a text from its start (#747). The caret was outside the field, and a tap
// at the end of the field put the next key into the middle of the value.

for (const id of ['text-onchange', 'text-onchange-react'] as const) {
  test(
    id + ' shows the end of a long line and takes a tap there',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Name');
      // Digits: no keyboard corrects or capitalizes them. 200 of them are wider than any of the test windows.
      const long = '1234567890'.repeat(20);
      await field.tap();
      await field.fill(long);
      await field.pressSequentially('7');
      await expect(field).toHaveValue(long + '7');
      const box = await atRest(field);
      await screen.tapAt({ x: box.x + box.width - 12, y: box.y + box.height / 2 });
      await field.pressSequentially('8');
      await expect(field).toHaveValue(long + '78');
    },
  );

  test(
    id + ' shows the last of many lines and takes a tap there',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const area = screen.getByRole('textbox', 'Notes');
      const lines = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].join('\n');
      await area.tap();
      await area.fill(lines);
      await area.pressSequentially('0');
      await expect(area).toHaveValue(lines + '0');
      const box = await atRest(area);
      // Right of the text, half a line above the bottom edge.
      await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height - 16 });
      await area.pressSequentially('5');
      await expect(area).toHaveValue(lines + '05');
    },
  );
}
