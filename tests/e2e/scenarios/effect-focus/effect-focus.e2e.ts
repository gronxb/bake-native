import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// `focus()` of a button in an effect, with an `onFocus` that sets state: the effect runs once and the new state is
// shown (#801). A hang shows as a button that does not answer.

for (const id of ['effect-focus', 'effect-focus-react'] as const)
  for (const place of ['Layout effect', 'Effect', 'There and back']) {
    test(
      `${id} runs an effect that moves the focus once: ${place}`,
      { tags: scenarioTags(id) },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        await expect(screen.getByTestId('state')).toHaveText('Focus 0');
        await screen.getByRole('button', 'Sound').tap();
        await screen.getByRole('button', place).tap();
        await expect(screen.getByTestId('mode')).toHaveText(place);
        // "There and back" ends where it began. A desktop host reports only the end of a turn (#800).
        if (place !== 'There and back') await expect(screen.getByTestId('state')).toHaveText('Focus 1');
        await screen.getByRole('button', 'Count').tap();
        await expect(screen.getByTestId('runs')).toHaveText('Runs 1');
      },
    );
  }
