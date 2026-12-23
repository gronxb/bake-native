import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { typeFocused } from '../../support/type-focused.ts';

// Text that is longer than its field: the end that was just typed is in view, and a tap means the text under it.
// macOS and Windows once always drew such a text from its start (#747). The caret was outside the field, and a tap
// at the end of the field put the next key into the middle of the value.

for (const id of ['text-onchange', 'text-onchange-react'] as const) {
  test(
    id + ' shows the end of a long line and takes a tap there',
    { tags: scenarioTags(id) },
    async ({ app, browser, desktop, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Name');
      // Digits: no keyboard corrects or capitalizes them. 200 of them are wider than any of the test windows.
      const long = '1234567890'.repeat(20);
      await field.tap();
      await field.fill(long);
      await typeFocused(field, '7', { browser, desktop, device });
      await expect(field).toHaveValue(long + '7');
      const box = await atRest(field);
      // The caret is at the end already, so this shows where the tap lands, not that it came: without it, the
      // test would still pass.
      await screen.tapAt({ x: box.x + box.width - 12, y: box.y + box.height / 2 });
      await typeFocused(field, '8', { browser, desktop, device });
      await expect(field).toHaveValue(long + '78');
    },
  );

  test(
    id + ' shows the last of many lines and takes a tap there',
    { tags: scenarioTags(id) },
    async ({ app, browser, desktop, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const area = screen.getByRole('textbox', 'Notes');
      const lines = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].join('\n');
      await area.tap();
      await area.fill(lines);
      await typeFocused(area, '0', { browser, desktop, device });
      await expect(area).toHaveValue(lines + '0');
      const box = await atRest(area);
      // Right of the text: first the caret goes to a line at the top, then to the last one. The taps are half
      // the field apart, too far for a double tap (Android counts one within 100 dp).
      await screen.tapAt({ x: box.x + box.width / 4, y: box.y + 16 });
      await screen.tapAt({ x: box.x + (box.width * 3) / 4, y: box.y + box.height - 16 });
      await typeFocused(area, '5', { browser, desktop, device });
      await expect(area).toHaveValue(lines + '05');
    },
  );
}
