import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// The row of a field moves, gets another parent or is hidden as soon as a tap gives the field the focus
// (#550). No test here types before that: a hardware key and `adb shell input` end Android's touch mode,
// and an endless exchange of focus and blur (#638) needs touch mode. Keep it so in new tests of the focus.

for (const id of ['keyed-move', 'keyed-move-react'] as const) {
  const open = async ({ app, device, platform, screen }: Fixtures, move: string) => {
    await openScenario({ app, device, platform }, id);
    await screen.getByRole('button', 'Tap: ' + move).tap();
    await screen.getByRole('textbox', 'Note A').tap();
  };
  /** The app answers, and another field takes the focus and text. */
  const answers = async (screen: Fixtures['screen'], order: string) => {
    await screen.getByRole('button', 'Reverse').tap();
    await expect(screen.getByTestId('state')).toHaveText(new RegExp('^Order ' + order + ' '));
    const other = screen.getByRole('textbox', 'Note B');
    await other.tap();
    await expect(other).toBeFocused();
    await other.pressSequentially('hi');
    await expect(other).toHaveValue('hi');
  };
  const tags = [...scenarioTags(id), 'a11y'];

  test(
    id + ' keeps the focus of a tapped field whose row moves',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await open({ app, device, platform, screen }, 'last');
      await expectRows(screen, 'BCA');
      await expect(screen.getByRole('textbox', 'Note A')).toBeFocused();
      await expect(screen.getByTestId('state')).toHaveText('Order BCA focus 1 blur 0');
      await answers(screen, 'ACB');
    },
  );

  test(
    id + ' answers after the row of a tapped field gets another parent',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await open({ app, device, platform, screen }, 'other');
      await expect(screen.getByRole('textbox', 'Note A')).toBeVisible();
      await answers(screen, 'CBA');
    },
  );

  // The app hears the blur once, after the commit that hides the row. A call of blur() in the handler blurs at once.
  for (const [move, name, when] of [
    ['hide', 'is hidden', ' after the row was hidden'],
    ['hide, blur', 'is hidden with a call of blur()', ''],
  ])
    test(
      id + ' takes the focus from a tapped field whose row ' + name,
      { tags },
      async ({ app, device, platform, screen }: Fixtures) => {
        await open({ app, device, platform, screen }, move);
        await expect(screen.getByTestId('row-A')).toBeHidden();
        await expect(screen.getByTestId('state')).toHaveText('Order ABC focus 1 blur 1' + when);
        await answers(screen, 'CBA');
      },
    );
}
