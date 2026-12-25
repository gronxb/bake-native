import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Issue 1170: a List is 300 x 200 with a padding of 20 / 32 / 40 / 16 (top, right, bottom, left) and 20 rows
// of 50. The numbers are Chromium's for the same box with 20 blocks in it.
for (const id of ['list-padding', 'list-padding-react'] as const) {
  test(
    `${id} keeps the rows inside the padding, which scrolls with them`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const press = (name: string) => screen.getByRole('button', name).tap();
      // The text above a List is as wide as it and ends where it starts.
      const place = async (list: 'ref' | 'plain', row: number) => {
        const edge = await screen.getByTestId(list + '-edge').boundingBox();
        const box = await screen.getByTestId(`${list}-${row}`).boundingBox();
        return [box.x - edge.x, box.y - edge.y - edge.height, box.width, box.height].map(Math.round);
      };

      for (const list of ['plain', 'ref'] as const) {
        await expect.poll(() => place(list, 0)).toEqual([16, 20, 252, 50]);
        await expect.poll(() => place(list, 1)).toEqual([16, 70, 252, 50]);
      }

      await press('End');
      await expect.poll(() => place('ref', 19)).toEqual([16, 110, 252, 50]);

      // As scrollIntoView({ block: 'start' }): at the edge of the List, not below the padding.
      await press('Row 5');
      await expect.poll(() => place('ref', 5)).toEqual([16, 0, 252, 50]);

      // A larger padding does not scroll: the rows move down by the difference.
      await press('More');
      await expect.poll(() => place('ref', 5)).toEqual([16, 10, 252, 50]);
    },
  );
}
