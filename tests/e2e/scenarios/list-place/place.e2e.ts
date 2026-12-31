import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssScale } from '../../support/css-box.ts';

// Issue 1170: two Lists of 160 x 260, below and beside other views, with 40 rows r0 to r39. Every number is
// what Chromium does with a scroll box of the same rows (docs/design/list-place). The chat has one row more
// before r0, so its row 8 is r7.
for (const id of ['list-place', 'list-place-react'] as const) {
  test(
    `${id} keeps the row in view in its place when rows come and go above it`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const scale = await cssScale(platform, device);
      const press = (name: string) => screen.getByRole('button', name).tap();
      // The text above a List ends where the List starts.
      const place = async (list: 'chat' | 'feed', row: string) => {
        const edge = await screen.getByTestId(list + '-edge').boundingBox();
        return Math.round(
          ((await screen.getByTestId(`${list}-${row}`).boundingBox()).y - edge.y - edge.height) / scale,
        );
      };
      const more = (count: number) => expect(screen.getByTestId('more')).toHaveText(`More ${count}`);

      // Five 50px rows and 10px of the sixth intersect the 260px viewport.
      const visible = (first: number) =>
        expect(screen.getByTestId('feed-edge')).toHaveText(Array.from({ length: 6 }, (_, i) => first + i).join(','));
      await visible(0);
      await press('Row 8');
      await visible(8);
      await expect.poll(() => place('chat', 'r7')).toBe(0);
      await expect.poll(() => place('feed', 'r8')).toBe(0);
      for (const [name, count] of [
        ['Add', 2],
        ['Add', 4],
        ['Remove', 2],
      ] as const) {
        await press(name);
        await more(count);
        await visible(8 + count);
        expect(await place('chat', 'r7'), `chat after ${name}`).toBe(0);
        expect(await place('feed', 'r8'), `feed after ${name}`).toBe(0);
        expect(await place('chat', 'r8'), `the next row after ${name}`).toBe(40);
      }

      // At the top, the feed is at its start and shows the new rows. The chat starts at its end, so its row stays.
      await press('Top');
      await expect.poll(() => place('chat', 'r0')).toBe(56 + 40 + 56);
      await expect.poll(() => place('feed', 'm1')).toBe(0);
      await press('Add');
      await more(4);
      await expect.poll(() => place('feed', 'm3')).toBe(0);
      expect(await place('chat', 'r0')).toBe(56 + 40 + 56);
    },
  );

  for (const [button, when] of [
    ['Glide', 'on the way'],
    ['Glide, add', 'in the same event'],
  ] as const)
    test(
      `${id} ends an animated scrollToIndex at its row when rows come ${when}`,
      { tags: scenarioTags(id) },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        const scale = await cssScale(platform, device);
        await screen.getByRole('button', button).tap();
        await expect(screen.getByTestId('more')).toHaveText('More 2');
        const place = async () => {
          const edge = await screen.getByTestId('feed-edge').boundingBox();
          return Math.round(((await screen.getByTestId('feed-r30').boundingBox()).y - edge.y - edge.height) / scale);
        };
        await expect.poll(place).toBe(0);
      },
    );

  // 40 rows of 50 with an estimate of 40, in a List of 160 x 120. A row gets its height when it comes into view.
  for (const [button, add, last, expected] of [
    ['Note 20', false, 'n20', 0],
    ['Last note', true, 'n40', 70],
    ['Last note now', true, 'n40', 70],
  ] as const)
    test(
      `${id} ends "${button}" at its row when the rows are higher than their estimate`,
      { tags: scenarioTags(id) },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        const scale = await cssScale(platform, device);
        if (add) await screen.getByRole('button', 'Add note').tap();
        await screen.getByRole('button', button).tap();
        const row = screen.getByTestId('note-' + last);
        await expect(row, 'the row of the scroll is there').toBeVisible();
        const place = async () => {
          const edge = await screen.getByTestId('note-edge').boundingBox();
          return Math.round(((await row.boundingBox()).y - edge.y - edge.height) / scale);
        };
        await expect.poll(place).toBe(expected);
      },
    );

  // Four rows of 60 with an estimate of 20, in a List of 160 x 120. It scrolls to its end before they have heights.
  test(
    `${id} opens a short chat at its end, and it follows a new row`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const scale = await cssScale(platform, device);
      const place = async (row: string) => {
        const edge = await screen.getByTestId('note-edge').boundingBox();
        return Math.round(((await screen.getByTestId('answer-' + row).boundingBox()).y - edge.y - edge.height) / scale);
      };
      await screen.getByRole('button', 'Open answers').tap();
      await expect(screen.getByTestId('answer-a3'), 'the last row is there').toBeVisible();
      await expect.poll(() => place('a3')).toBe(60);
      await screen.getByRole('button', 'Add note').tap();
      await expect(screen.getByTestId('answer-a4'), 'the new row is there').toBeVisible();
      await expect.poll(() => place('a4')).toBe(60);
    },
  );

  // An app hides its "Scroll to end" by this, and nobody touches the list.
  test(
    `${id} hears in onScroll of a scroll that the app made`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const atEnd = screen.getByTestId('notes-at-end');
      await expect(atEnd).toHaveText('Not at the end');
      for (const button of ['Last note now', 'Last note']) {
        await screen.getByRole('button', button).tap();
        await expect(atEnd, button).toHaveText('At the end');
        await screen.getByRole('button', 'Note 20').tap();
        await expect(atEnd, 'Note 20').toHaveText('Not at the end');
      }
    },
  );
}
