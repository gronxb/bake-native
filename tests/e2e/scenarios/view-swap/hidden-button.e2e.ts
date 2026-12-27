import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';

// tests/view-swap: Undo has `hidden` until the first swap. It takes no room and no screen reader finds it, so
// Help moves down by the height of Undo and the gap when Undo comes, and back when it goes.
const HEIGHT = 44;
const GAP = 16;

for (const id of ['view-swap', 'view-swap-react'] as const) {
  test(
    `${id}: a button with hidden takes no room, and comes and goes`,
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const undo = screen.getByRole('button', 'Undo');
      const top = async () => (await atRest(screen.getByRole('button', 'Help'))).y;
      await expect(screen.getByRole('button', 'Stop')).toBeVisible();
      await expect(undo).toHaveCount(0);
      const start = await top();
      for (const shown of [true, false]) {
        await screen.getByRole('button', 'Swap').tap();
        await (shown ? expect(undo).toBeVisible() : expect(undo).toHaveCount(0));
        await expect
          .poll(async () => Math.round((await top()) - start), {
            message: `Help, with Undo ${shown ? 'shown' : 'hidden'}`,
          })
          .toBe(shown ? HEIGHT + GAP : 0);
      }
    },
  );
}
