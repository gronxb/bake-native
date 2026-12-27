import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssScale } from '../../support/css-box.ts';

// Issue 1162: a List of 260 with three sections of 100 rows. A closed section has rows that render nothing.
// A header is 40 high with its text at 10, a row is 30 high with its text at 4.5.
const HEAD = 10;
const ROW = 4.5;
for (const id of ['list-sections', 'list-sections-react'] as const) {
  const open = async ({ app, device, platform, screen }: Pick<Fixtures, 'app' | 'device' | 'platform' | 'screen'>) => {
    await openScenario({ app, device, platform }, id);
    const scale = await cssScale(platform, device);
    /** The top of the header or row in the List, whose top is the lower edge of the text above it. */
    const isAt = (name: string, top: number, when: string) =>
      expect
        .poll(
          async () => {
            const text = screen.getByTestId(name);
            if (!(await text.isVisible())) return `${name} is not there`;
            const edge = await screen.getByTestId('edge').boundingBox();
            const y = ((await text.boundingBox()).y - edge.y - edge.height) / scale;
            const off = y - (name.length === 1 ? HEAD : ROW) - top;
            return Math.abs(off) <= 1 ? 'there' : `${name} is ${off.toFixed(1)} below ${top}`;
          },
          { message: when },
        )
        .toBe('there');
    return { isAt, press: (name: string) => screen.getByRole('button', name).tap() };
  };

  test(
    `${id} gives a closed section no height, and its rows when it opens`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      const { isAt, press } = await open({ app, device, platform, screen });
      for (const [name, top] of [
        ['a', 0],
        ['b', 40],
        ['c', 80],
      ] as const)
        await isAt(name, top, 'all closed');
      await press('A');
      for (const [name, top] of [
        ['a', 0],
        ['a0', 40],
        ['a1', 70],
        ['a6', 220],
      ] as const)
        await isAt(name, top, 'A open');
      await press('A');
      for (const [name, top] of [
        ['a', 0],
        ['b', 40],
        ['c', 80],
      ] as const)
        await isAt(name, top, 'A closed again');
      await expect(screen.getByTestId('a0')).toHaveCount(0);
    },
  );

  test(
    `${id} shows one row of a closed section when the data says so`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      const { isAt, press } = await open({ app, device, platform, screen });
      await isAt('b', 40, 'all closed');
      for (let round = 0; round < 2; round++) {
        await press('Pin');
        await isAt('a50', 40, 'pinned');
        await isAt('b', 70, 'pinned');
        await press('Pin');
        await isAt('b', 40, 'not pinned');
      }
    },
  );

  test(
    `${id} keeps the section in view in its place when the one above it opens and closes`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      const { isAt, press } = await open({ app, device, platform, screen });
      await press('B');
      await isAt('b0', 80, 'B open');
      await press('To B');
      await isAt('b', 0, 'at B');
      for (const when of ['A open', 'A closed']) {
        await press('A');
        await expect(screen.getByTestId('edge')).toHaveText(when === 'A open' ? 'Open: ba' : 'Open: b');
        await isAt('b', 0, when);
        await isAt('b1', 70, when);
      }
      await press('Top');
      await isAt('a', 0, 'at the top');
      await isAt('b', 40, 'at the top');
    },
  );
}
