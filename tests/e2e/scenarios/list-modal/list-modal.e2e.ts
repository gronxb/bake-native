import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A Modal covers the window, also when it is written in a row of a List that is not at the corner of the page.
for (const id of ['list-modal', 'list-modal-react'] as const) {
  test(
    `${id} shows the menu of a List row where the menu of the page is`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const places = async (from: string) => {
        await screen.getByRole('button', `Menu ${from}`).tap();
        await expect(screen.getByTestId('from')).toHaveText(`Menu of ${from}`);
        const text = await screen.getByTestId('from').boundingBox();
        const dock = await screen.getByTestId('dock').boundingBox();
        await screen.getByRole('button', 'Done').tap();
        await expect(screen.getByTestId('closed')).toHaveText(`Closed: ${from} done`);
        return [text, dock].map(({ x, y, width, height }) => [x, y, width, height].map(Math.round));
      };
      const page = await places('page');
      for (const row of ['A', 'C']) expect(await places(row)).toEqual(page);
    },
  );
}
