import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A List with `stickyToBottom` opens at its last row (#565). The desktop host once bound the last rows
// on the `.baked` first screen without telling JavaScript, so the rows showed the wrong lines.

/** The place of `line` in rows counted from the list's bottom edge, or `null` when it has no element.
 *  Sizes are in rows, because the unit of a box differs between platforms. */
async function placeOf(screen: Screen, line: number, rowsInView: number): Promise<number | null> {
  const text = screen.getByText('Line ' + line, { exact: true });
  const found = await text.count();
  if (found === 0) return null;
  if (found > 1) throw new Error(`Line ${line} is there ${found} times`);
  const [list, { y, height }] = [await screen.getByTestId('lines').boundingBox(), await text.boundingBox()];
  return Math.floor((list.y + list.height - (y + height / 2)) / (list.height / rowsInView));
}

/** The list shows `last` at its bottom edge, and the lines above it in source order. */
async function expectLastLines(screen: Screen, last: number, rowsInView = 4): Promise<void> {
  await expect
    .poll(async () => {
      const places: string[] = [];
      for (const line of [last - 2, last - 1, last])
        places.push(line + '@' + (await placeOf(screen, line, rowsInView)));
      return places.join(' ');
    })
    .toBe(`${last - 2}@2 ${last - 1}@1 ${last}@0`);
}

for (const id of ['sticky-list', 'sticky-list-react'] as const) {
  test(
    id + ' opens at its last rows, in order, and stays there',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expectLastLines(screen, 32);

      await screen.getByRole('button', 'Add line').tap();
      await expectLastLines(screen, 33);

      // A swipe names the way the content is read: 'up' shows earlier lines.
      const list = screen.getByTestId('lines');
      await list.swipe({ direction: 'up' });
      // Below the bottom edge, or without an element. A row that is only cut off can still count as visible.
      await expect.poll(async () => ((await placeOf(screen, 33, 4)) ?? -1) < 0).toBe(true);
      await expect
        .poll(async () => {
          await list.swipe({ direction: 'down' });
          return placeOf(screen, 33, 4);
        })
        .toBe(0);
      await expectLastLines(screen, 33);

      await screen.getByRole('button', 'Resize').tap();
      await expectLastLines(screen, 33, 3);
    },
  );
}
