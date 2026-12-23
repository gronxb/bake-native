import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { heldFor } from '../../support/hold.ts';

// Throw-away proof of the check in support/hold.ts: a hold of 300 ms that was sent as a tap must fail.
for (const id of ['pressed-look', 'pressed-look-react'] as const) {
  test(`${id}: a tap is no hold`, { tags: scenarioTags(id) }, async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    for (const where of ['page', 'scroll']) {
      const button = screen.getByTestId(`${where} transform`);
      const problem = await heldFor(screen, 300, `${id}, ${where} transform`, () => button.tap()).then(
        () => 'none',
        (error: Error) => error.message,
      );
      console.log('PROOF', id, where, problem);
      expect(problem).toContain(
        `${id}, ${where} transform: Asked for a press of 300 ms, but the page was pressed for `,
      );
    }
  });
}
