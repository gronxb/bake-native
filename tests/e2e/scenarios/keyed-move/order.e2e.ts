import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// Keyed rows that change their order (#550). On native hosts the driver once removed a moved node
// before it inserted it, and the core drops a removed node: the moved rows were gone.

for (const id of ['keyed-move', 'keyed-move-react'] as const) {
  test(
    id + ' shows every row in the new order, with the text typed into it',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expectRows(screen, 'ABC');
      const field = screen.getByRole('textbox', 'Note A');
      await field.tap();
      await field.pressSequentially('hi');
      await expect(field).toHaveValue('hi');

      await screen.getByRole('button', 'Reverse').tap();
      await expectRows(screen, 'CBA');
      await screen.getByRole('button', 'Last to top').tap();
      await expectRows(screen, 'ACB');
      await screen.getByRole('button', 'Reverse').tap();
      await expectRows(screen, 'BCA');
      await expect(field).toHaveValue('hi');
    },
  );
}
